import type { Diagnostic } from '../shared/types';
import { useSettings } from '../settings/settings';
import { extname, isWithin } from '../vfs/paths';
import type { FsEvent, ProjectFs } from '../vfs/types';
import { languageForPath, type Language } from './languages';
import { monaco } from './monaco';
import { isScript, setTsConfig, typeCheck } from './typescript';
import { toUri } from './uris';

const SAVE_DELAY = 600;

/** How much of a project the TypeScript service gets to know by itself. */
const MAX_BACKGROUND_FILES = 500;
const MAX_BACKGROUND_BYTES = 4 * 1024 * 1024;
const SCRIPTS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx']);
const GENERATED = /\/(node_modules|dist|build|out|coverage|vendor|\.git)\/|\.min\.js$/;

interface Entry {
  path: string;
  model: monaco.editor.ITextModel;
  /** The model's version that equals the file. */
  savedVersion: number;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export interface DocumentsHost {
  dirtyChanged(paths: ReadonlySet<string>): void;
  /** The first edit turns a passing look into an open file. */
  edited(path: string): void;
  /** A file changed underneath unsaved edits. */
  conflict(path: string, reload: () => void): void;
  saveFailed(path: string, message: string): void;
}

/**
 * The open text buffers of one project.
 *
 * The file system holds what is saved, a model holds what is on screen. Edits
 * flow to the file system shortly after typing stops, and changes made by
 * programs, the terminal or an import flow back into the models.
 */
export class Documents {
  readonly #fs: ProjectFs;
  readonly #host: DocumentsHost;
  readonly #entries = new Map<string, Entry>();
  readonly #dirty = new Set<string>();
  readonly #unsubscribe: () => void;
  #scriptsLoaded = false;

  constructor(fs: ProjectFs, host: DocumentsHost) {
    this.#fs = fs;
    this.#host = host;
    this.#unsubscribe = fs.subscribe((events) => this.#follow(events));
    this.#readTsConfig();
  }

  /** The model of a text file. Null for binary and missing files. */
  open(path: string): monaco.editor.ITextModel | null {
    const known = this.#entries.get(path);
    if (known) return known.model;
    const stat = this.#fs.stat(path);
    if (!stat || stat.kind !== 'file' || stat.binary) return null;
    const { model } = this.#create(path);
    if (isScript(model)) this.#loadScripts();
    return model;
  }

  language(path: string): Language {
    return languageForPath(path, this.#entries.get(path)?.model.getLineContent(1));
  }

  /** Overrides the language until the file is closed. */
  setLanguage(path: string, id: string): void {
    const entry = this.#entries.get(path);
    if (entry) monaco.editor.setModelLanguage(entry.model, id);
  }

  isDirty(path: string): boolean {
    return this.#dirty.has(path);
  }

  /** What the user sees, saved or not. */
  text(path: string): string {
    return this.#entries.get(path)?.model.getValue(undefined, true) ?? this.#fs.readText(path);
  }

  save(path: string): void {
    const entry = this.#entries.get(path);
    if (!entry) return;
    clearTimeout(entry.timer);
    if (!entry.dirty) return;
    try {
      this.#fs.writeFile(path, entry.model.getValue(undefined, true), { origin: 'editor' });
      entry.savedVersion = entry.model.getAlternativeVersionId();
      this.#setDirty(entry, false);
    } catch (error) {
      this.#host.saveFailed(path, error instanceof Error ? error.message : String(error));
    }
  }

  saveAll(): void {
    for (const path of [...this.#dirty]) this.save(path);
  }

  /** Throws unsaved edits away. */
  revert(path: string): void {
    const entry = this.#entries.get(path);
    if (!entry || !this.#fs.exists(path)) return;
    this.#replace(entry, this.#fs.readText(path));
  }

  /** The file is no longer shown anywhere. Scripts stay for the language service. */
  release(path: string): void {
    const entry = this.#entries.get(path);
    if (!entry || entry.dirty || (this.#scriptsLoaded && isBackground(path))) return;
    this.#drop(entry);
  }

  async typeCheck(paths: string[]): Promise<Diagnostic[]> {
    this.#loadScripts();
    for (const path of paths) this.open(path);
    return typeCheck(paths);
  }

  dispose(): void {
    this.#unsubscribe();
    for (const entry of [...this.#entries.values()]) this.#drop(entry);
    // Library files opened through "go to definition" belong to no project.
    for (const model of monaco.editor.getModels()) model.dispose();
  }

  #create(path: string): Entry {
    const text = this.#fs.readText(path);
    const language = languageForPath(path, text.slice(0, 200).split('\n', 1)[0]);
    const uri = toUri(path);
    monaco.editor.getModel(uri)?.dispose();
    const model = monaco.editor.createModel(text, language.id, uri);
    const { tabSize, insertSpaces } = useSettings.getState();
    // Colours carry meaning here. Rainbow brackets would only add noise.
    model.updateOptions({ bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false } });
    model.detectIndentation(language.indent?.tabs ? false : insertSpaces, language.indent?.size ?? tabSize);

    const entry: Entry = {
      path,
      model,
      savedVersion: model.getAlternativeVersionId(),
      dirty: false,
      timer: undefined,
    };
    model.onDidChangeContent((event) => {
      if (event.isFlush) return;
      this.#edited(entry);
    });
    this.#entries.set(path, entry);
    return entry;
  }

  #edited(entry: Entry): void {
    const dirty = entry.model.getAlternativeVersionId() !== entry.savedVersion;
    this.#setDirty(entry, dirty);
    clearTimeout(entry.timer);
    if (!dirty) return;
    this.#host.edited(entry.path);
    if (useSettings.getState().autoSave) entry.timer = setTimeout(() => this.save(entry.path), SAVE_DELAY);
  }

  #setDirty(entry: Entry, dirty: boolean): void {
    if (entry.dirty === dirty) return;
    entry.dirty = dirty;
    if (dirty) this.#dirty.add(entry.path);
    else this.#dirty.delete(entry.path);
    this.#host.dirtyChanged(new Set(this.#dirty));
  }

  #drop(entry: Entry): void {
    clearTimeout(entry.timer);
    this.#entries.delete(entry.path);
    this.#setDirty(entry, false);
    entry.model.dispose();
  }

  #follow(events: FsEvent[]): void {
    for (const event of events) {
      if (event.path === '/tsconfig.json' || (event.type === 'move' && event.from === '/tsconfig.json')) {
        this.#readTsConfig();
      }
      if (event.origin === 'editor') continue;
      switch (event.type) {
        case 'create':
        case 'update': {
          const entry = this.#entries.get(event.path);
          if (entry) this.#refresh(entry);
          else if (event.kind === 'file' && this.#scriptsLoaded && isBackground(event.path)) this.open(event.path);
          break;
        }
        case 'delete':
          for (const entry of this.#within(event.path)) this.#drop(entry);
          break;
        case 'move':
          for (const entry of this.#within(event.from)) this.#rename(entry, event.path + entry.path.slice(event.from.length));
          break;
      }
    }
  }

  #within(path: string): Entry[] {
    return [...this.#entries.values()].filter((entry) => isWithin(entry.path, path));
  }

  #refresh(entry: Entry): void {
    const stat = this.#fs.stat(entry.path);
    if (!stat || stat.binary) return this.#drop(entry);
    const text = this.#fs.readText(entry.path);
    if (entry.model.getValue(undefined, true) === text) return;
    if (entry.dirty) this.#host.conflict(entry.path, () => this.revert(entry.path));
    else this.#replace(entry, text);
  }

  /** Swaps only the part that differs, so cursors, folds and undo survive. */
  #replace(entry: Entry, text: string): void {
    const { model } = entry;
    const current = model.getValue();
    if (text.includes('\r\n') !== current.includes('\r\n')) {
      model.setValue(text);
    } else {
      let start = 0;
      const shorter = Math.min(current.length, text.length);
      while (start < shorter && current[start] === text[start]) start++;
      let end = 0;
      while (end < shorter - start && current[current.length - 1 - end] === text[text.length - 1 - end]) end++;
      const range = monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(current.length - end));
      model.pushEditOperations([], [{ range, text: text.slice(start, text.length - end) }], () => null);
    }
    clearTimeout(entry.timer);
    entry.savedVersion = model.getAlternativeVersionId();
    this.#setDirty(entry, false);
  }

  /** Models can't change their address, so a renamed file gets a new one. */
  #rename(entry: Entry, path: string): void {
    const text = entry.dirty ? entry.model.getValue(undefined, true) : null;
    this.#drop(entry);
    if (!this.#fs.exists(path)) return;
    const next = this.#create(path);
    if (text !== null) next.model.setValue(text);
    if (text !== null) this.#edited(next);
  }

  /** Gives the language service every script, not only the ones on screen. */
  #loadScripts(): void {
    if (this.#scriptsLoaded) return;
    this.#scriptsLoaded = true;
    let files = 0;
    let bytes = 0;
    for (const stat of this.#fs.walk()) {
      if (stat.kind !== 'file' || stat.binary || !isBackground(stat.path) || this.#entries.has(stat.path)) continue;
      bytes += stat.size;
      if (++files > MAX_BACKGROUND_FILES || bytes > MAX_BACKGROUND_BYTES) break;
      this.#create(stat.path);
    }
  }

  #readTsConfig(): void {
    const stat = this.#fs.stat('/tsconfig.json');
    setTsConfig(stat && !stat.binary ? this.#fs.readText('/tsconfig.json') : null);
  }
}

function isBackground(path: string): boolean {
  return (SCRIPTS.has(extname(path)) || path.endsWith('.json')) && !GENERATED.test(path);
}

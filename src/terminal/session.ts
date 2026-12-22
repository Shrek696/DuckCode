import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITerminalOptions } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { Unsubscribe } from '../shared/types';
import { FileLinks, locate } from './links';
import type { Screen } from './shell/screen';
import { Shell } from './shell/shell';
import type { TerminalAppearance, TerminalHost, TerminalSession } from './types';
import { charProperties, charWidth } from './unicode';

const SCROLLBACK = 5000;
/** Smaller than this is a panel that is being opened or closed, not one to write in. */
const MIN_COLUMNS = 10;
const UNICODE = 'duckcode';
/** Ctrl with these letters belongs to the shell. The browser keeps the others. */
const SHELL_LETTERS = new Set('acdeghklnpruwy');

/** xterm as something the shell can write on. */
class XtermScreen implements Screen {
  readonly #terminal: Terminal;
  readonly #waiting = new Set<(column: number) => void>();
  #closed = false;
  columns: number;
  rows: number;
  version = 0;

  constructor(terminal: Terminal) {
    this.#terminal = terminal;
    this.columns = terminal.cols;
    this.rows = terminal.rows;
  }

  write(text: string): void {
    if (this.#closed) return;
    this.version++;
    this.#terminal.write(text);
  }

  column(): Promise<number> {
    if (this.#closed) return Promise.resolve(0);
    return new Promise((resolve) => {
      this.#waiting.add(resolve);
      // xterm works through a queue. This comes back when everything before it is done.
      this.#terminal.write('', () => {
        this.#waiting.delete(resolve);
        resolve(this.#terminal.buffer.active.cursorX);
      });
    });
  }

  /** In step with the queue as well: what was written before is laid out for the old size. */
  resize(columns: number, rows: number): void {
    this.columns = columns;
    this.rows = rows;
    this.#terminal.write('', () => this.#terminal.resize(columns, rows));
  }

  close(): void {
    this.#closed = true;
    for (const resolve of this.#waiting) resolve(0);
    this.#waiting.clear();
  }
}

/** The shell in an xterm window. */
export class XtermSession implements TerminalSession {
  readonly #terminal: Terminal;
  readonly #screen: XtermScreen;
  readonly #shell: Shell;
  readonly #fit = new FitAddon();
  readonly #busyListeners = new Set<(busy: boolean) => void>();
  /** Lives as long as the session and moves between the elements it is attached to. */
  readonly #holder = document.createElement('div');
  #opened = false;
  #disposed = false;

  constructor(host: TerminalHost, appearance: TerminalAppearance) {
    this.#terminal = new Terminal({
      ...toOptions(appearance),
      allowProposedApi: true,
      convertEol: true,
      drawBoldTextInBrightColors: false,
      scrollback: SCROLLBACK,
    });
    const terminal = this.#terminal;
    terminal.unicode.register({ version: UNICODE, wcwidth: charWidth, charProperties });
    terminal.unicode.activeVersion = UNICODE;
    terminal.loadAddon(this.#fit);
    terminal.loadAddon(new WebLinksAddon((event, address) => openAddress(event, address)));
    this.#holder.style.cssText = 'width:100%;height:100%';

    this.#screen = new XtermScreen(terminal);
    // Pasted text arrives marked as such, so it can't press Enter.
    this.#screen.write('\u001b[?2004h');
    this.#shell = new Shell({
      host,
      screen: this.#screen,
      storage: readableStorage(),
      onBusy: (busy) => {
        for (const listener of [...this.#busyListeners]) listener(busy);
      },
    });
    terminal.onData((data) => this.#shell.input(data));
    terminal.attachCustomKeyEventHandler((event) => this.#handleKey(event));
    terminal.registerLinkProvider(
      new FileLinks(
        terminal,
        (reference) => locate(host.fs, this.#shell.cwd, reference),
        (location) => host.openFile(location.path, location),
      ),
    );
    void this.#remeasure();
  }

  get busy(): boolean {
    return this.#shell.busy;
  }

  get cwd(): string {
    return this.#shell.cwd;
  }

  attach(element: HTMLElement): void {
    if (this.#disposed) return;
    element.append(this.#holder);
    if (!this.#opened) {
      this.#terminal.open(this.#holder);
      this.#opened = true;
    }
    this.fit();
    this.#terminal.refresh(0, this.#terminal.rows - 1);
  }

  detach(): void {
    this.#holder.remove();
  }

  execute(commandLine: string): Promise<number> {
    if (!this.#disposed) this.#terminal.scrollToBottom();
    return this.#shell.execute(commandLine);
  }

  interrupt(): void {
    this.#shell.interrupt();
  }

  clear(): void {
    this.#shell.clear();
  }

  focus(): void {
    this.#terminal.focus();
  }

  fit(): void {
    if (this.#disposed || !this.#opened || !this.#holder.isConnected) return;
    const size = this.#fit.proposeDimensions();
    // Hidden panels have no size. Everything would be squeezed into one column.
    if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows) || size.cols < MIN_COLUMNS) return;
    if (this.#holder.clientHeight === 0 || (size.cols === this.#screen.columns && size.rows === this.#screen.rows)) return;
    this.#shell.resize(() => this.#screen.resize(size.cols, size.rows));
  }

  setAppearance(appearance: TerminalAppearance): void {
    if (this.#disposed) return;
    this.#terminal.options = toOptions(appearance);
    this.fit();
    void this.#remeasure();
  }

  onBusy(listener: (busy: boolean) => void): Unsubscribe {
    this.#busyListeners.add(listener);
    return () => this.#busyListeners.delete(listener);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#shell.dispose();
    this.#screen.close();
    this.#busyListeners.clear();
    this.#terminal.dispose();
    this.#holder.remove();
  }

  /** Fonts arrive late. xterm measured the letters of the one that stood in until then. */
  async #remeasure(): Promise<void> {
    const { fontFamily, fontSize } = this.#terminal.options;
    const wanted = `${fontSize}px ${fontFamily}`;
    try {
      const loaded = await Promise.all([document.fonts.load(wanted), document.fonts.load(`700 ${wanted}`)]);
      if (loaded.flat().length === 0 || this.#disposed || this.#terminal.options.fontFamily !== fontFamily) return;
    } catch {
      return;
    }
    // Only a change makes xterm measure again.
    this.#terminal.options.fontFamily = 'monospace';
    this.#terminal.options.fontFamily = fontFamily;
    this.fit();
  }

  /** False leaves a key to the browser. */
  #handleKey(event: KeyboardEvent): boolean {
    const { key, ctrlKey, altKey, metaKey, shiftKey, type } = event;
    // Reload, full screen and the developer tools are more useful than what a terminal does with these.
    if (/^F\d+$/.test(key)) return false;
    // AltGr counts as Ctrl and Alt on Windows, and types characters such as @ and {.
    if (!ctrlKey || altKey || metaKey || key.length !== 1) return true;
    const letter = key.toLowerCase();
    if (letter === 'c' && (shiftKey || this.#terminal.hasSelection())) {
      if (type === 'keydown') this.#copy(event);
      return false;
    }
    // The browser pastes, and xterm hears about it. That needs no permission.
    if (letter === 'v') return false;
    if (!/[a-z]/.test(letter)) return true;
    return !shiftKey && SHELL_LETTERS.has(letter);
  }

  #copy(event: KeyboardEvent): void {
    event.preventDefault();
    const text = this.#terminal.getSelection();
    if (text === '') return;
    const done = (): void => this.#terminal.clearSelection();
    const byCommand = (): void => {
      // xterm answers the copy event with its selection.
      if (document.execCommand('copy')) done();
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, byCommand);
    else byCommand();
  }
}

function toOptions({ minimumContrast, ...appearance }: TerminalAppearance): ITerminalOptions {
  return { ...appearance, minimumContrastRatio: minimumContrast };
}

function openAddress(event: MouseEvent, address: string): void {
  event.preventDefault();
  // Programs print whatever they like. Only web pages may be opened, and they get no hold of this one.
  if (/^https?:\/\//i.test(address)) window.open(address, '_blank', 'noopener,noreferrer');
}

function readableStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

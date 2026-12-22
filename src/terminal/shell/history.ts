const MAX_ENTRIES = 500;
const MAX_LENGTH = 4000;

/** Where commands are remembered. The part of localStorage that is needed. */
export type HistoryStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const historyKey = (projectId: string): string => `duckcode:terminal-history:${projectId}`;

/** Commands of one project, oldest first. Whatever is in storage may be anything. */
export class History {
  readonly #storage: HistoryStorage | null;
  readonly #key: string;
  #entries: string[];

  constructor(projectId: string, storage: HistoryStorage | null) {
    this.#storage = storage;
    this.#key = historyKey(projectId);
    this.#entries = this.#load();
  }

  get entries(): readonly string[] {
    return this.#entries;
  }

  add(line: string): void {
    const entry = line.trim();
    if (entry === '' || entry.length > MAX_LENGTH || entry === this.#entries.at(-1)) return;
    // Another tab may have added something in the meantime.
    this.#entries = [...this.#load(), entry].slice(-MAX_ENTRIES);
    this.#save();
  }

  clear(): void {
    this.#entries = [];
    this.#save();
  }

  #load(): string[] {
    if (!this.#storage) return this.#entries ?? [];
    try {
      const stored: unknown = JSON.parse(this.#storage.getItem(this.#key) ?? '[]');
      if (!Array.isArray(stored)) return [];
      return stored.filter((entry): entry is string => typeof entry === 'string' && entry !== '' && entry.length <= MAX_LENGTH).slice(-MAX_ENTRIES);
    } catch {
      return this.#entries ?? [];
    }
  }

  #save(): void {
    try {
      this.#storage?.setItem(this.#key, JSON.stringify(this.#entries));
    } catch {
      // Storage is full or blocked. The commands are still there until the page closes.
    }
  }
}

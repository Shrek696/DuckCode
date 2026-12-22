/** What the shell writes on. xterm in the browser, a small imitation in the tests. */
export interface Screen {
  readonly columns: number;
  readonly rows: number;
  /** Goes up with every write. */
  readonly version: number;
  write(text: string): void;
  /** The cursor's column once everything written so far has been shown. 0 is the left edge. */
  column(): Promise<number>;
}

/** The column, asked again whenever something was written while waiting for the answer. */
export async function settledColumn(screen: Screen): Promise<number> {
  for (;;) {
    const { version } = screen;
    const column = await screen.column();
    if (version === screen.version) return column;
  }
}

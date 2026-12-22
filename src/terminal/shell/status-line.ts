import { truncate } from '../unicode';
import { quiet } from './paint';
import type { Screen } from './screen';

/** Most programs are running before anyone could read this. */
const DELAY_MS = 150;

/** One line that says what is going on, rewritten in place and gone without a trace. */
export class StatusLine {
  readonly #screen: Screen;
  #text = '';
  #timer: ReturnType<typeof setTimeout> | undefined;
  #visible = false;

  constructor(screen: Screen) {
    this.#screen = screen;
  }

  get visible(): boolean {
    return this.#visible;
  }

  /** `prepare` makes room when the line is about to appear. */
  set(text: string, prepare: () => void): void {
    this.#text = text;
    if (this.#visible) return this.#draw();
    this.#timer ??= setTimeout(() => {
      prepare();
      this.#visible = true;
      this.#screen.write('\u001b[?25l');
      this.#draw();
    }, DELAY_MS);
  }

  clear(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#visible) return;
    this.#visible = false;
    this.#screen.write('\r\u001b[K\u001b[?25h');
  }

  #draw(): void {
    this.#screen.write(`\r${quiet(truncate(this.#text, this.#screen.columns - 1))}\u001b[K`);
  }
}

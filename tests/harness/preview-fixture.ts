import type { FrameLocator, Page } from '@playwright/test';
import type { PreviewEvent, PreviewOptions, PreviewState } from '../../src/preview/types';
import { expect, test as base } from './fixture';

export type SiteFiles = Record<string, string | number[]>;

/** One preview on the harness page, seen from a test. */
export class PreviewDriver {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  /** What the user's page looks like from the outside. */
  get content(): FrameLocator {
    return this.page.frameLocator('iframe[title="Preview"]').frameLocator('iframe');
  }

  /** Shows a page in a new session and waits until it has loaded. */
  open(files: SiteFiles, entry = '/index.html', options: Partial<PreviewOptions> = {}): Promise<PreviewEvent[]> {
    return this.#run('open', files, entry, options);
  }

  /** Shows a page in the session there is. */
  load(files: SiteFiles, entry = '/index.html', options: Partial<PreviewOptions> = {}): Promise<PreviewEvent[]> {
    return this.#run('load', files, entry, options);
  }

  #run(method: 'open' | 'load', files: SiteFiles, entry: string, options: Partial<PreviewOptions>): Promise<PreviewEvent[]> {
    return this.page.evaluate(
      ([name, given, path, settings]) => {
        const contents = Object.entries(given).map(([key, value]) => [key, typeof value === 'string' ? value : new Uint8Array(value)]);
        return window.harness.preview[name](Object.fromEntries(contents) as Record<string, string>, path, settings);
      },
      [method, files, entry, options] as const,
    );
  }

  events(): Promise<PreviewEvent[]> {
    return this.page.evaluate(() => window.harness.preview.events());
  }

  state(): Promise<PreviewState> {
    return this.page.evaluate(() => window.harness.preview.state());
  }

  stop(): Promise<void> {
    return this.page.evaluate(() => window.harness.preview.stop());
  }

  /** Text of the console messages, waiting until there are as many as expected. */
  async logs(count?: number): Promise<string[]> {
    const read = async (): Promise<string[]> =>
      (await this.events()).flatMap((event) => (event.type === 'console' ? [event.text] : []));
    if (count !== undefined) await expect.poll(async () => (await read()).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(count);
    return read();
  }

  /** Waits for an event of one kind, such as the first error. */
  async next<T extends PreviewEvent['type']>(type: T, index = 0): Promise<Extract<PreviewEvent, { type: T }>> {
    const find = async () => (await this.events()).filter((event) => event.type === type)[index];
    await expect.poll(find, { timeout: 10_000, message: `an event of type ${type}` }).toBeDefined();
    return (await find()) as Extract<PreviewEvent, { type: T }>;
  }

  async all<T extends PreviewEvent['type']>(type: T): Promise<Extract<PreviewEvent, { type: T }>[]> {
    return (await this.events()).filter((event) => event.type === type) as Extract<PreviewEvent, { type: T }>[];
  }
}

export const test = base.extend<{ preview: PreviewDriver }>({
  preview: async ({ harness }, use) => {
    await use(new PreviewDriver(harness));
    // A test may have left the page hanging. Closing the frame has to work anyway.
    await harness.evaluate(() => window.harness.preview.close());
  },
});

export { expect };

/** A small valid picture of one colour, as the bytes of a PNG file. */
export const PNG = [
  ...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
];

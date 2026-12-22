import { isInSite } from '../../../preview/importmap';
import { errorHeader, parseStack } from '../../workers/javascript/stack';
import type { RawLocation } from '../protocol';
import type { Resources } from './resources';

export interface PlacedFrame extends RawLocation {
  name: string;
}

/**
 * Reads stack traces. Browsers name scripts by the `sourceURL` in them, by their
 * blob: address or by both, so everything is brought to the project's addresses
 * first. The app then translates those to files and lines.
 */
export class Places {
  readonly #resources: Resources;

  constructor(resources: Resources) {
    this.#resources = resources;
  }

  /** Null for this runtime itself, which nobody wants to see in a stack trace. */
  addressOf(url: string): string | null {
    if (url.startsWith('blob:')) return this.#resources.nameOf(url);
    if (isInSite(url)) return url.replace(/#.*$/s, '');
    return /^https?:/i.test(url) ? url : null;
  }

  frames(stack: unknown): PlacedFrame[] {
    return parseStack(typeof stack === 'string' ? stack : '').flatMap(({ name, url, line, column }) => {
      const address = this.addressOf(url);
      return address === null ? [] : [{ name, url: address, line, column }];
    });
  }

  /** The innermost place in the project's own code. */
  innermost(stack: unknown): RawLocation | undefined {
    const frame = this.frames(stack).find(({ url }) => isInSite(url));
    return frame && { url: frame.url, line: frame.line, column: frame.column };
  }

  /** The same text in every browser. */
  render(error: Error): string {
    return [errorHeader(error), ...this.lines(error.stack)].join('\n');
  }

  lines(stack: unknown): string[] {
    return this.frames(stack).map(({ name, url, line, column }) =>
      name ? `    at ${name} (${url}:${line}:${column})` : `    at ${url}:${line}:${column}`,
    );
  }

  /** Brings blob: addresses inside logged text to the project's addresses. */
  replaceIn(text: string): string {
    if (!text.includes('blob:')) return text;
    return text.replace(/blob:null\/[\w-]+(?:#[^\s:)]*)?/g, (address) => this.#resources.nameOf(address) ?? address);
  }
}

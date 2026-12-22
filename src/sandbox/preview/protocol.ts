import type { ConsoleLevel } from '../../runtime/types';
import type { ImportMap } from '../../preview/importmap';

/**
 * What crosses the preview's sandbox boundary.
 *
 *   app ──HostCommand──► preview page ──PageBoot──► the user's page
 *   app ◄──HostEvent──── preview page ◄──PageMessage[]── the user's page
 *
 * Everything on its way to the app is untrusted. The host page limits how much
 * there is of it, and src/preview/messages.ts checks and rebuilds each message.
 */

/** All a page needs. Nothing in it belongs to another project or to the app. */
export interface PageBoot {
  /** The address the page believes it has, with query and hash. */
  url: string;
  html: string;
  /** Every file of the project, by path. */
  files: Map<string, Blob>;
  /** Stylesheets again as text, because the addresses in them have to be filled in. */
  styles: Map<string, string>;
  /** Classic scripts in the form the browser gets, by path. */
  scripts: Map<string, string>;
  /** Modules in the form the browser gets, by address. */
  modules: Map<string, string>;
  /** Scripts written in the page itself, by the offset of their text in `html`. */
  inline: Map<number, InlineScript>;
  /** One script with a function for each attribute like onclick, by the offset of its value. */
  handlers: { code: string; offsets: number[] } | null;
  importMap: ImportMap;
  options: { network: boolean; loopGuard: boolean };
  state: PageState;
}

export interface InlineScript {
  kind: 'classic' | 'module';
  code: string;
}

/** What a page finds again after a reload or on the next page. */
export interface PageState {
  local: [string, string][];
  session: [string, string][];
  cookies: [string, string][];
  scroll: { x: number; y: number } | null;
  referrer: string;
}

export type HostCommand =
  | { type: 'load'; load: number; boot: PageBoot }
  | { type: 'ping'; id: number };

export type HostEvent =
  | { type: 'ready' }
  | { type: 'pong'; id: number }
  | { type: 'page'; load: number; messages: unknown[] };

/** A place in a script as the browser reports it. The app translates it. */
export interface RawLocation {
  url: string;
  line: number;
  column: number;
}

export type PageMessage =
  | { type: 'console'; level: ConsoleLevel; text: string; at?: RawLocation }
  | { type: 'error'; message: string; stack?: string; at?: RawLocation }
  | { type: 'missing'; path: string; from?: string }
  | { type: 'blocked'; url: string; directive: string }
  | { type: 'clear' }
  /** The page has been parsed, and then: everything in it has loaded. */
  | { type: 'progress'; stage: 'parsed' | 'loaded' }
  /** A link, a form or a script leads to another address. */
  | { type: 'navigate'; url: string; mode: 'push' | 'replace' | 'reload' }
  | { type: 'state'; area: 'local' | 'session' | 'cookies'; key: string; value: string | null }
  | { type: 'scroll'; x: number; y: number };

export const HELLO = 'duckcode:page-ready';

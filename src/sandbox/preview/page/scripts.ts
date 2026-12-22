import { isInSite, resolveSpecifier } from '../../../preview/importmap';
import { parseUrl, pathOf, RUNTIME, urlOf } from '../../../preview/site';
import { resolveImport } from '../../../runtime/bundler/resolve';
import type { PageBoot } from '../protocol';
import type { createLoopGuard } from './guard';
import type { Resources } from './resources';

type Handler = (this: unknown, event: unknown) => unknown;

export interface ScriptHooks {
  boot: PageBoot;
  resources: Resources;
  location: Location;
  guard: ReturnType<typeof createLoopGuard>;
  silence(error: object): void;
}

/** Provides what the prepared scripts refer to, see src/preview/script.ts. */
export function installScriptSupport({ boot, resources, location, guard, silence }: ScriptHooks): void {
  const handlers = new Map<number, Handler>();

  /** Where an `import()` leads. Throws what is wrong in the words the bundler uses. */
  const resolve = (specifier: string, importer: string): string => {
    const address = resolveSpecifier(specifier, importer, boot.importMap);
    if (/^(?:data|blob):/i.test(address)) return address;
    const found = resolveImport(pathOf(address) ?? address, '/', boot.files, boot.options.network);
    if (found.kind === 'url') return found.url;
    if (found.kind === 'file') return urlOf(found.path);
    const explained = resolveImport(specifier, pathOf(importer) ?? '/', boot.files, boot.options.network);
    throw new TypeError(explained.kind === 'error' ? explained.message : found.message);
  };

  const support = {
    location: undefined as unknown,
    pace: guard.pace,
    tick: guard.tick,

    importFrom: (importer: string) => async (specifier: unknown): Promise<unknown> => {
      const target = resolve(String(specifier), importer);
      if (isInSite(target) && !boot.modules.has(target)) {
        throw new TypeError(`${pathOf(target)!.slice(1)} could not be imported.`);
      }
      return import(/* @vite-ignore */ target);
    },
    resolveFrom: (importer: string) => (specifier: unknown): string => {
      const address = resolveSpecifier(String(specifier), importer, boot.importMap);
      return parseUrl(address, importer)?.href ?? address;
    },
    /** `import './style.css'`, the way bundlers understand it. */
    importStyle(path: string): string {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = urlOf(path);
      document.head.append(link);
      return '';
    },
    brokenModule(message: string): Error {
      const error = new Error(message);
      silence(error);
      return error;
    },
    on: (offset: number, handler: Handler) => void handlers.set(offset, handler),
    handle: (offset: number, element: unknown, event: unknown) => handlers.get(offset)?.call(element, event),
    /** Takes DuckCode's own elements out of the page again. */
    hide: () => document.querySelectorAll('script[data-duckcode]').forEach((script) => script.remove()),
  };
  // `location = 'next.html'` has to work as well.
  Object.defineProperty(support, 'location', {
    get: () => location,
    set: (address: string) => {
      location.href = address;
    },
  });
  Object.defineProperty(support, 'pace', { get: () => guard.pace });
  void resources;
  Object.defineProperty(window, RUNTIME, { value: Object.freeze(support) });
}

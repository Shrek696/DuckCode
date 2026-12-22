import { isInSite } from '../../../preview/importmap';
import { pathOf } from '../../../preview/site';
import type { InspectOptions } from '../../workers/javascript/inspect';
import { inspect } from '../../workers/javascript/inspect';
import { errorHeader } from '../../workers/javascript/stack';
import type { RawLocation } from '../protocol';
import type { Channel } from './channel';
import { natives } from './natives';
import type { Places } from './places';
import type { Resources } from './resources';

export interface ErrorReporter {
  listen(): void;
  missing(path: string): void;
  /** Errors that have been reported in another way already. */
  silence(error: object): void;
}

export function createErrorReporter(
  channel: Channel,
  places: Places,
  resources: Resources,
  page: string,
  inspection: Partial<InspectOptions>,
): ErrorReporter {
  const silenced = new WeakSet<object>();
  const seen = new Set<string>();
  const once = (key: string): boolean => !seen.has(key) && seen.size < 1000 && Boolean(seen.add(key));

  const report = (value: unknown, kind: string, fallback: { message: string; at?: RawLocation }): void => {
    if (typeof value === 'object' && value !== null && silenced.has(value)) return;
    const isError = value instanceof Error;
    const shown = isError ? places.replaceIn(inspect(value, inspection).plain) : fallback.message;
    const message = isError ? errorHeader(value) : fallback.message;
    const at = (isError && places.innermost(value.stack)) || fallback.at;
    channel.send({
      type: 'error',
      message: places.replaceIn(message),
      stack: `${kind} ${shown}`,
      ...(at && { at }),
    });
  };

  const missing = (path: string): void => {
    if (!once(`missing ${path}`)) return;
    channel.send({ type: 'missing', path, from: resources.wantedBy(path) ?? page });
  };

  const onError = (event: ErrorEvent): void => {
    if (event.defaultPrevented) return;
    const { error, message, filename, lineno, colno } = event as { error: unknown } & ErrorEvent;
    const url = filename ? places.addressOf(filename) : null;
    const text = message.replace(/^Uncaught (?:Error: )?/, '');
    report(error, 'Uncaught', {
      message: error === null || error === undefined ? text : inspect(error, inspection).plain,
      ...(url !== null && lineno > 0 && { at: { url, line: lineno, column: Math.max(1, colno) } }),
    });
  };

  const onRejection = (event: PromiseRejectionEvent): void => {
    if (event.defaultPrevented) return;
    report(event.reason, 'Uncaught (in promise)', { message: inspect(event.reason, inspection).plain });
  };

  /** An element whose file could not be loaded. */
  const onFailedElement = (element: Element): void => {
    const attribute = element.localName === 'link' || element instanceof SVGElement ? 'href' : 'src';
    const written = natives.getAttribute.call(element, attribute);
    if (!written) return;
    const name = resources.nameOf(written);
    if (name !== null) {
      const path = pathOf(name)!;
      if (element.localName !== 'script' && element.localName !== 'link' && once(`damaged ${path}`)) {
        channel.send({ type: 'error', message: `${path.slice(1)} could not be shown. The file may be damaged or in a format this browser doesn’t know.` });
      }
      return;
    }
    const url = new URL(written, document.baseURI).href;
    if (isInSite(url)) missing(pathOf(url)!);
    else if (!blocked.has(url) && once(`failed ${url}`)) {
      channel.send({ type: 'error', message: `${url} could not be loaded.` });
    }
  };

  const blocked = new Set<string>();
  const onViolation = ({ blockedURI, effectiveDirective }: SecurityPolicyViolationEvent): void => {
    if (!blockedURI.includes(':')) return; // "inline", "eval" or a bare scheme.
    if (isInSite(blockedURI)) {
      const path = pathOf(blockedURI)!;
      if (!resources.has(path) && effectiveDirective !== 'form-action') missing(path);
      return;
    }
    blocked.add(blockedURI);
    if (once(`blocked ${blockedURI}`)) channel.send({ type: 'blocked', url: blockedURI, directive: effectiveDirective });
  };

  return {
    missing,
    silence: (error) => silenced.add(error),
    listen() {
      natives.addEventListener(
        'error',
        (event: Event) => {
          if (event instanceof ErrorEvent) return runLast('error', event, onError);
          // Give the policy's own report the first word on what went wrong.
          const element = event.target;
          if (element instanceof Element) natives.setTimeout(() => onFailedElement(element), 0);
        },
        true,
      );
      natives.addEventListener('unhandledrejection', (event) => runLast('unhandledrejection', event, onRejection), true);
      document.addEventListener('securitypolicyviolation', onViolation);
    },
  };
}

/**
 * Calls a function after all listeners the page has for this event, so it knows
 * whether one of them took care of it.
 */
export function runLast<E extends Event>(type: string, event: E, action: (event: E) => void): void {
  let done = false;
  const run = (): void => {
    if (done) return;
    done = true;
    window.removeEventListener(type, run);
    action(event);
  };
  natives.addEventListener(type, run);
  // For listeners that stop the event on its way.
  natives.setTimeout(run, 0);
}

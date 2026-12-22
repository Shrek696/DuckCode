import { MESSAGE_LIMITS, parsePath } from '../sandbox/validate';
import type { HostEvent, PageMessage, RawLocation } from '../sandbox/preview/protocol';

/**
 * Checks everything the preview's sandbox sends.
 *
 * A page can send whatever it likes, so nothing here trusts a type, a length or
 * a path, and accepted messages are rebuilt field by field. Anything malformed
 * becomes null and is dropped.
 */
export const PAGE_LIMITS = {
  /** Per message. */
  textChars: 100_000,
  urlChars: 4_000,
  /** Messages accepted at a time. The host page never sends more. */
  batch: 2_100,
  /** Characters of one storage entry, and of all entries of an area together. */
  storageChars: 5_000_000,
} as const;

type Fields = Record<string, unknown>;

export function parseHostEvent(value: unknown): HostEvent | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'ready':
      return { type: 'ready' };
    case 'pong':
      return isCount(value.id) ? { type: 'pong', id: value.id } : null;
    case 'page':
      if (!isCount(value.load) || !Array.isArray(value.messages)) return null;
      return { type: 'page', load: value.load, messages: value.messages.slice(0, PAGE_LIMITS.batch) };
    default:
      return null;
  }
}

export function parsePageMessage(value: unknown): PageMessage | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'console': {
      const { level, text } = value;
      if (level !== 'log' && level !== 'info' && level !== 'warn' && level !== 'error' && level !== 'debug') return null;
      if (typeof text !== 'string') return null;
      const at = parseRawLocation(value.at);
      return { type: 'console', level, text: clip(text), ...(at && { at }) };
    }
    case 'error': {
      if (typeof value.message !== 'string') return null;
      const at = parseRawLocation(value.at);
      return {
        type: 'error',
        message: value.message.slice(0, MESSAGE_LIMITS.messageChars),
        ...(typeof value.stack === 'string' && { stack: value.stack.slice(0, MESSAGE_LIMITS.messageChars) }),
        ...(at && { at }),
      };
    }
    case 'missing': {
      const path = shortText(value.path);
      if (path === null) return null;
      const from = parsePath(value.from);
      return { type: 'missing', path, ...(from !== null && { from }) };
    }
    case 'blocked': {
      const url = shortText(value.url);
      const directive = shortText(value.directive);
      return url === null || directive === null ? null : { type: 'blocked', url, directive: directive.slice(0, 100) };
    }
    case 'clear':
      return { type: 'clear' };
    case 'progress':
      return value.stage === 'parsed' || value.stage === 'loaded' ? { type: 'progress', stage: value.stage } : null;
    case 'navigate': {
      const { mode } = value;
      const url = shortText(value.url);
      if (url === null || (mode !== 'push' && mode !== 'replace' && mode !== 'reload')) return null;
      return { type: 'navigate', url, mode };
    }
    case 'state': {
      const { area, key, value: item } = value;
      if (area !== 'local' && area !== 'session' && area !== 'cookies') return null;
      if (typeof key !== 'string' || (typeof item !== 'string' && item !== null)) return null;
      if (key.length + (item?.length ?? 0) > PAGE_LIMITS.storageChars) return null;
      return { type: 'state', area, key, value: item };
    }
    case 'scroll':
      return isDistance(value.x) && isDistance(value.y) ? { type: 'scroll', x: value.x, y: value.y } : null;
    default:
      return null;
  }
}

function parseRawLocation(value: unknown): RawLocation | null {
  if (!isRecord(value)) return null;
  const url = shortText(value.url);
  if (url === null || !isPosition(value.line)) return null;
  return { url, line: value.line, column: isPosition(value.column) ? value.column : 1 };
}

function shortText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value.slice(0, PAGE_LIMITS.urlChars) : null;
}

function clip(text: string): string {
  return text.length > PAGE_LIMITS.textChars ? `${text.slice(0, PAGE_LIMITS.textChars)}\n... output shortened` : text;
}

function isDistance(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e9;
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isPosition(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

import type { Diagnostic, FileChange, SourceLocation } from '../shared/types';
import type { DebugFrame, DebugPause, DebugVariable, ResultTable, RunEvent, SqlObject, SqlValue } from '../runtime/types';
import { FS_LIMITS } from '../vfs/types';
import { sanitizeUntrustedPath } from '../vfs/paths';
import type { HostEvent, ProgramMessage } from './protocol';

/**
 * Checks everything that comes out of the sandbox.
 *
 * A program can post whatever it likes, so nothing here trusts a type, a length
 * or a path. Accepted messages are rebuilt field by field: unknown fields and
 * objects with surprises don't get through. Anything malformed becomes null and
 * is dropped by the caller.
 */
export const MESSAGE_LIMITS = {
  /** Per message. The relay already applies the run's own output limit. */
  textChars: 8_000_000,
  messageChars: 20_000,
  tableRows: 10_000,
  tableColumns: 1_000,
  schemaObjects: 5_000,
  imageBytes: 16 * 1024 * 1024,
  imagePixels: 64_000_000,
  changes: FS_LIMITS.maxFiles,
  frames: 500,
  variables: 5_000,
} as const;

type Fields = Record<string, unknown>;

export function parseHostEvent(value: unknown): HostEvent | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'ready':
      return { type: 'ready' };
    case 'pong':
      return isCount(value.id) ? { type: 'pong', id: value.id } : null;
    case 'killed':
      return isCount(value.run) ? { type: 'killed', run: value.run } : null;
    case 'crashed':
      return isCount(value.run) ? { type: 'crashed', run: value.run, message: line(value.message) } : null;
    default:
      return null;
  }
}

export function parseProgramMessage(value: unknown): ProgramMessage | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'started':
    case 'output-limit':
      return { type: value.type };
    case 'end':
      if (!Number.isInteger(value.exitCode)) return null;
      return {
        type: 'end',
        // Like in a shell, only the lowest byte is reported.
        exitCode: (value.exitCode as number) & 255,
        ...(typeof value.message === 'string' && { message: line(value.message) }),
      };
    case 'request':
      if (!isCount(value.id) || typeof value.method !== 'string') return null;
      return { type: 'request', id: value.id, method: value.method, params: value.params };
    case 'response':
      if (!isCount(value.id) || typeof value.ok !== 'boolean') return null;
      return { type: 'response', id: value.id, ok: value.ok, value: value.value };
    default:
      return parseRunEvent(value);
  }
}

function parseRunEvent(value: Fields): RunEvent | null {
  switch (value.type) {
    case 'stdout':
    case 'stderr':
      return typeof value.text === 'string' ? { type: value.type, text: clip(value.text) } : null;

    case 'console': {
      const { level, text, ansi } = value;
      if (level !== 'log' && level !== 'info' && level !== 'warn' && level !== 'error' && level !== 'debug') return null;
      if (typeof text !== 'string' || typeof ansi !== 'string') return null;
      const location = parseLocation(value.location);
      return { type: 'console', level, text: clip(text), ansi: clip(ansi), ...(location && { location }) };
    }

    case 'phase': {
      const { phase } = value;
      if (phase !== 'installing' && phase !== 'compiling' && phase !== 'running') return null;
      return { type: 'phase', phase, ...(typeof value.detail === 'string' && { detail: line(value.detail) }) };
    }

    case 'diagnostic': {
      const diagnostic = parseDiagnostic(value.diagnostic);
      return diagnostic && { type: 'diagnostic', diagnostic };
    }

    case 'table': {
      const table = parseTable(value.table);
      return table && { type: 'table', table };
    }

    case 'image': {
      const { bytes } = value;
      if (!(bytes instanceof Uint8Array) || !isPng(bytes)) return null;
      return {
        type: 'image',
        mime: 'image/png',
        bytes,
        ...(typeof value.title === 'string' && { title: line(value.title) }),
      };
    }

    case 'files': {
      if (!Array.isArray(value.changes)) return null;
      const changes = value.changes.slice(0, MESSAGE_LIMITS.changes).map(parseChange).filter((change) => change !== null);
      return changes.length > 0 ? { type: 'files', changes } : null;
    }

    case 'stdin-request':
    case 'resumed':
      return { type: value.type };

    case 'paused': {
      const pause = parsePause(value.pause);
      return pause && { type: 'paused', pause };
    }

    default:
      return null;
  }
}

export function parseLocation(value: unknown): SourceLocation | null {
  if (!isRecord(value)) return null;
  const path = parsePath(value.path);
  if (path === null || !isPosition(value.line)) return null;
  return { path, line: value.line, ...(isPosition(value.column) && { column: value.column }) };
}

export function parseDiagnostic(value: unknown): Diagnostic | null {
  if (!isRecord(value)) return null;
  const path = parsePath(value.path);
  const { severity } = value;
  if (path === null || !isPosition(value.line)) return null;
  if (severity !== 'error' && severity !== 'warning' && severity !== 'info' && severity !== 'hint') return null;
  if (typeof value.message !== 'string' || typeof value.source !== 'string') return null;
  return {
    path,
    line: value.line,
    column: isPosition(value.column) ? value.column : 1,
    ...(isPosition(value.endLine) && { endLine: value.endLine }),
    ...(isPosition(value.endColumn) && { endColumn: value.endColumn }),
    severity,
    message: value.message.slice(0, MESSAGE_LIMITS.messageChars),
    source: line(value.source),
    ...(typeof value.code === 'string' && { code: line(value.code) }),
  };
}

export function parseTable(value: unknown): ResultTable | null {
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return null;
  if (!isCount(value.rowCount) || typeof value.statement !== 'string') return null;
  const columns = value.columns.slice(0, MESSAGE_LIMITS.tableColumns).map((name) => line(name));
  const rows: SqlValue[][] = [];
  for (const row of value.rows.slice(0, MESSAGE_LIMITS.tableRows)) {
    if (!Array.isArray(row) || row.length !== value.columns.length) return null;
    rows.push(row.slice(0, columns.length).map(parseSqlValue));
  }
  return {
    statement: value.statement.slice(0, MESSAGE_LIMITS.messageChars),
    columns,
    rows,
    rowCount: value.rowCount,
    truncated: value.truncated === true || rows.length < value.rowCount,
    ...(isCount(value.rowsAffected) && { rowsAffected: value.rowsAffected }),
    durationMs: typeof value.durationMs === 'number' && value.durationMs >= 0 ? value.durationMs : 0,
  };
}

function parseSqlValue(value: unknown): SqlValue {
  if (value === null || typeof value === 'number') return value;
  if (typeof value === 'string') return clip(value);
  if (isRecord(value) && isCount(value.blobBytes) && typeof value.hex === 'string') {
    return { blobBytes: value.blobBytes, hex: value.hex.slice(0, 256).replace(/[^0-9a-f]/gi, '') };
  }
  return null;
}

/** What a database contains, as told by the sandbox. */
export function parseSchema(value: unknown): SqlObject[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MESSAGE_LIMITS.schemaObjects).flatMap((object: unknown): SqlObject[] => {
    if (!isRecord(object) || typeof object.name !== 'string' || !Array.isArray(object.columns)) return [];
    const { type } = object;
    if (type !== 'table' && type !== 'view' && type !== 'index' && type !== 'trigger') return [];
    const columns = object.columns.slice(0, MESSAGE_LIMITS.tableColumns).filter(isRecord);
    return [
      {
        type,
        name: line(object.name),
        columns: columns.map(({ name, type: columnType, primaryKey, notNull }) => ({
          name: line(name),
          type: line(columnType),
          primaryKey: primaryKey === true,
          notNull: notNull === true,
        })),
        rowCount: isCount(object.rowCount) ? object.rowCount : null,
      },
    ];
  });
}

function parseChange(value: unknown): FileChange | null {
  if (!isRecord(value)) return null;
  const path = parsePath(value.path);
  if (path === null || path === '/') return null;
  switch (value.type) {
    case 'write': {
      const { content } = value;
      if (typeof content !== 'string' && !(content instanceof Uint8Array)) return null;
      if (content.length > FS_LIMITS.maxFileBytes) return null;
      return { type: 'write', path, content };
    }
    case 'mkdir':
    case 'delete':
      return { type: value.type, path };
    default:
      return null;
  }
}

function parsePause(value: unknown): DebugPause | null {
  if (!isRecord(value) || !Array.isArray(value.frames)) return null;
  const { reason } = value;
  if (reason !== 'breakpoint' && reason !== 'step' && reason !== 'pause' && reason !== 'exception' && reason !== 'entry') {
    return null;
  }
  const frames = value.frames.slice(0, MESSAGE_LIMITS.frames).map((frame: unknown): DebugFrame | null => {
    if (!isRecord(frame) || !isCount(frame.id) || !isPosition(frame.line)) return null;
    const path = parsePath(frame.path);
    return path === null ? null : { id: frame.id, name: line(frame.name), path, line: frame.line };
  });
  if (frames.includes(null)) return null;
  return {
    reason,
    ...(typeof value.message === 'string' && { message: value.message.slice(0, MESSAGE_LIMITS.messageChars) }),
    frames: frames as DebugFrame[],
  };
}

export function parseScopes(value: unknown): { name: string; variables: DebugVariable[] }[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).flatMap((scope: unknown) =>
    isRecord(scope) ? [{ name: line(scope.name), variables: parseVariables(scope.variables) }] : [],
  );
}

export function parseVariables(value: unknown): DebugVariable[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MESSAGE_LIMITS.variables).flatMap((item: unknown) => parseVariable(item) ?? []);
}

export function parseVariable(value: unknown): DebugVariable | null {
  if (!isRecord(value) || typeof value.name !== 'string') return null;
  return {
    name: line(value.name),
    type: line(value.type),
    value: line(value.value),
    ...(isCount(value.ref) && { ref: value.ref }),
  };
}

/** Accepts only what `resolvePath` could have produced. */
export function parsePath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/')) return null;
  if (value === '/') return '/';
  const result = sanitizeUntrustedPath(value.slice(1));
  return result.ok && result.path === value ? value : null;
}

/** Signature plus sane dimensions, so nobody has to decode a decompression bomb. */
function isPng(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 33 || bytes.byteLength > MESSAGE_LIMITS.imageBytes) return false;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (signature.some((byte, index) => bytes[index] !== byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 && width * height <= MESSAGE_LIMITS.imagePixels;
}

/** A short single line for labels and messages. */
function line(value: unknown): string {
  return String(typeof value === 'string' ? value : '').slice(0, 2000);
}

function clip(text: string): string {
  return text.length > MESSAGE_LIMITS.textChars ? text.slice(0, MESSAGE_LIMITS.textChars) : text;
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

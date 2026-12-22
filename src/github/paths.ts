import { sanitizeUntrustedPath, type SanitizedPath } from '../vfs/paths';

/** What stands in for bytes that are not text. GitHub can't be asked for such a file. */
const BROKEN_TEXT = /\ufffd|\p{Surrogate}/u;

/**
 * Git writes every path as "a/b/c". The general rules also forgive backslashes,
 * doubled slashes and "./", which here can only mean another file or a trick.
 */
export function exactPath(name: string): SanitizedPath {
  if (BROKEN_TEXT.test(name)) return { ok: false, reason: 'The name is not valid text' };
  const result = sanitizeUntrustedPath(name);
  if (result.ok && result.path !== `/${name.normalize('NFC')}`) {
    return { ok: false, reason: 'The path contains a backslash, a doubled slash or a dot on its own' };
  }
  return result;
}

/**
 * Where a file of the repository goes in the project. With a folder, that
 * folder becomes the root. macOS writes accents in another way than the rest,
 * so both sides are brought to one form before they are compared.
 */
export function projectPath(path: string, folder: string | null): SanitizedPath {
  if (folder === null) return exactPath(path);
  const name = path.normalize('NFC');
  const start = `${folder.normalize('NFC')}/`;
  return name.startsWith(start) ? exactPath(name.slice(start.length)) : { ok: false, reason: 'Outside the folder' };
}

/** Encodes everything with a meaning in an address, and keeps the slashes. */
export function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

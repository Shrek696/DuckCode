import { Uri } from 'monaco-editor/editor/editor.api.js';

/** Project files live at file:///path, which is what TypeScript resolves imports by. */
export function toUri(path: string): Uri {
  return Uri.from({ scheme: 'file', path });
}

export function toPath(uri: Uri): string {
  return uri.path;
}

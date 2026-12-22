/** The editor as the rest of the app sees it. Always import this lazily. */
export { Documents, type DocumentsHost } from './documents';
export { setFormattingHost } from './formatting';
export { applyEditorTheme, configureMonaco, monaco } from './monaco';
export { setSqlSchemaSource } from './sql';
export { isLibrary } from './typescript';
export { toPath, toUri } from './uris';

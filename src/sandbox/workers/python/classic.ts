/**
 * Pyodide refuses to start in classic workers, because `import()` fails in some
 * of them. It recognises them by calling `importScripts`. Our workers have to be
 * classic, since module workers don't start in a sandbox, and `import()` of a
 * blob works in them. Has to be imported before Pyodide.
 */
(self as { importScripts?: unknown }).importScripts = undefined;

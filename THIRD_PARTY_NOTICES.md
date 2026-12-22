# Third-party notices

DuckCode is MIT licensed. It stands on the work below, which keeps its own
licences. The full licence texts are part of every build, in `licenses.txt`.

## Engines that run programs

These are separate programs. DuckCode ships them unmodified and loads them on
demand.

| Software | Used for | Licence | Source |
| --- | --- | --- | --- |
| [Pyodide](https://github.com/pyodide/pyodide) | Python | MPL-2.0 | On GitHub, tag 314.0.8 |
| [CPython](https://github.com/python/cpython), inside Pyodide | Python | PSF-2.0 | On GitHub |
| [sql.js](https://github.com/sql-js/sql.js) | SQL | MIT | On GitHub |
| [SQLite](https://sqlite.org), inside sql.js | SQL | Public domain | sqlite.org |
| [esbuild](https://github.com/evanw/esbuild) | Bundling JavaScript and TypeScript | MIT | On GitHub |
| [Ruff](https://github.com/astral-sh/ruff) | Checking and formatting Python | MIT | On GitHub |

Packages that a Python program imports are not part of DuckCode. They are loaded
from the Pyodide distribution on jsDelivr and have licences of their own. The list
is in `build/pyodide-packages.json`, which comes from Pyodide.

## Libraries

| Software | Licence |
| --- | --- |
| [Monaco Editor](https://github.com/microsoft/monaco-editor), with the TypeScript, HTML, CSS and JSON services it contains | MIT, TypeScript: Apache-2.0 |
| [xterm.js](https://github.com/xtermjs/xterm.js) | MIT |
| [React](https://github.com/facebook/react), [Zustand](https://github.com/pmndrs/zustand) | MIT |
| [Shiki](https://github.com/shikijs/shiki) grammars and TextMate engine | MIT, grammars: see their projects |
| [Prettier](https://github.com/prettier/prettier), [SQL Formatter](https://github.com/sql-formatter-org/sql-formatter) | MIT |
| [trace-mapping](https://github.com/jridgewell/sourcemaps) | MIT |
| [browser_wasi_shim](https://github.com/bjorn3/browser_wasi_shim) | MIT or Apache-2.0 |
| [Acorn](https://github.com/acornjs/acorn), [es-module-lexer](https://github.com/guybedford/es-module-lexer), [magic-string](https://github.com/Rich-Harris/magic-string) | MIT |
| [fflate](https://github.com/101arrowz/fflate) | MIT |
| [idb](https://github.com/jakearchibald/idb) | ISC |
| [DOMPurify](https://github.com/cure53/DOMPurify), inside Monaco | MPL-2.0 or Apache-2.0 |

`src/sandbox/workers/javascript/inspect.ts` prints values in the format of
`util.inspect` from [Node.js](https://github.com/nodejs/node) (MIT, copyright
Node.js contributors). It was written for DuckCode, following Node's layout rules.

## Fonts

All under the [SIL Open Font License 1.1](https://openfontlicense.org), packaged
by [Fontsource](https://fontsource.org): Gabarito, Fira Code, Geist Mono,
JetBrains Mono, Source Code Pro, Cascadia Code, Commit Mono, IBM Plex Mono.

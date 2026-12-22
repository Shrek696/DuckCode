# Runtimes

How DuckCode runs programs, what each language can and can't do, and how to add
another one. The security side is in [SECURITY.md](SECURITY.md).

## How a run works

1. The terminal or the interface calls `manager.run(request)` with a copy of the
   project's files (`src/runtime/manager.ts`). An imported project needs consent
   first.
2. The engine's files are loaded from DuckCode's own address, checked against
   their SHA-256 and kept in the browser's Cache Storage. The second time they
   come from there, also offline (`src/runtime/assets.ts`).
3. They go into `runner.html`, an invisible page in an origin of its own, over a
   private message port. That page compiles them once (`src/sandbox/runner/`).
4. The page starts **one new worker for each run**, so nothing is left over from
   the last program. The next worker is started in advance.
5. Output, errors, tables, pictures and changed files come back as events. Each
   one is checked before anything looks at it (`src/sandbox/validate.ts`).
6. Stopping terminates the worker. It never depends on the program.

The time limit counts from the program's first line. It pauses while the program
waits for input, for a download or in the debugger.

| Ends with | Exit code | Reason |
| --- | --- | --- |
| The program finished | its own | `completed`, or `error` if it isn't 0 |
| You stopped it | 130 | `stopped` |
| Time limit | 124 | `timeout` |
| Too much output | 137 | `output-limit` |
| The sandbox broke down | 139 | `crashed` |
| No consent, or the engine couldn't be loaded | 126 | `denied`, `unavailable` |

## Languages that run

| Language | Engine | First download | Input |
| --- | --- | --- | --- |
| JavaScript, TypeScript | The browser itself, bundled by esbuild 0.28 | 13.3 MB | Given in advance |
| Python | CPython 3.14 (Pyodide 314) | 12.9 MB | While it runs |
| SQL | SQLite 3.54 (sql.js) | 0.7 MB | None |

The settings show the same numbers with what is stored right now, and can remove
an engine again.

### JavaScript and TypeScript

A project is bundled into one ES module and runs in a worker. Multi-file imports,
CommonJS files, JSON, text files, TSX, import cycles and top-level `await` work.
Stack traces show the original files and lines.

- It is the browser's engine, **not Node.js**: no `process`, no file system
  module, no npm packages. An import of one says so in a sentence.
- There is no page, so `document` and `window` don't exist. HTML files open in the
  preview instead.
- `fetch('./data.json')` reads project files. Other addresses need network access,
  which each project has to be given.
- `prompt()` reads input that was passed in at the start. `scriptArgs` holds the
  arguments.
- A program ends when its module has settled and no timer or request is open. If a
  top-level `await` never settles, it ends after three seconds with exit code 13.
- Running doesn't check types. `tsc` in the terminal and the Problems panel do.
- Chrome and Edge keep most of `crypto.subtle` away from sandboxed workers.
  `digest()` and `randomUUID()` work everywhere, the rest only in Firefox and
  Safari.

### Python

Every program gets a fresh interpreter. Starting one normally takes seconds, so
the first run of a session starts it once, takes a picture of its memory, and all
programs start from that picture. In our tests that took 0.2 seconds.

- `input()`, `time.sleep()` and `asyncio.run()` wait without blocking the browser.
  This needs JavaScript Promise Integration. Where a browser lacks it, input has to
  be given in advance and the interactive mode is off.
- The project is mounted at `/project`. Files a program writes appear in the
  project as soon as they are closed, at most four times a second, and at the end.
- **Packages:** when a program imports a module of the
  [Pyodide collection](https://pyodide.org/en/stable/usage/packages-in-pyodide.html),
  such as NumPy, pandas or Matplotlib, DuckCode downloads it from
  `cdn.jsdelivr.net`, says so, and checks it against a pinned list of hashes
  (`build/pyodide-packages.json`). About 290 packages exist there. Others, and any
  from PyPI, can't be installed.
- `plt.show()` shows figures in the Output panel.
- There are no threads, no subprocesses, no sockets, and no desktop windows, so no
  `tkinter` and no `turtle`.
- Very deep recursion inside library code, for example `json.dumps` on data nested
  thousands of levels deep, ends the interpreter instead of raising
  `RecursionError`.

### SQL

A script runs statement by statement. Each one gives a table, or the number of
rows it changed. The first error stops the script; what ran before it is kept.

- The database is temporary, or a file of the project, chosen in the project's
  settings. Python's `sqlite3` can open the same file.
- It is written back when the script ends, so stopping a script undoes all of it.
- A table shows up to 10,000 rows. The rest is counted.
- It is SQLite, so scripts for MySQL or PostgreSQL may need changes. FTS5 is not
  built in, and `ATTACH` can't open other project files.
- A database file can have 64 MB.

## Languages that can only be edited

Highlighting, search and the file tools work for many more languages. They are
marked as editor-only and are never pretended to run.

<!-- verdict: go, java, rust, c# -->

## Browser support

Tested with Playwright 1.66 in Chromium 161, Firefox 162 and WebKit 27.2, the
engine of Safari.

| Feature | Needed for | Without it |
| --- | --- | --- |
| WebAssembly, workers | Everything here | Programs don't run, and DuckCode says so |
| JavaScript Promise Integration | Live `input()`, interactive mode | Input in advance |
| Cache Storage, which needs https or localhost | Keeping engines | They are downloaded each session |

Cross-origin isolation headers are not needed, so any static host will do. In
Firefox and Safari the sandbox shares a thread with DuckCode, but programs run in
workers, so an endless loop doesn't slow down the interface.

## Adding a language

Say you want to run Lua.

1. **Find an engine** compiled to WebAssembly that needs neither network nor
   cross-origin isolation, with a licence that allows redistribution. Try it with a
   crash, an endless loop, a large output and missing files before writing code.
2. **Serve its files.** Install the npm package and name the files in `PACKAGES` in
   `build/runtime-assets.ts`. Size and hash are filled in by the build.
3. **Write the worker** in `src/sandbox/workers/lua/worker.ts`. Call
   `serveEngine({ boot, run })` from `workers/kernel.ts`. `boot` gets the files,
   `run` gets the program and returns an exit code. Print with `program.stdout()`,
   read with `program.stdin.readLine()`, and call `program.started()` right before
   the program's first line. Everything a worker needs has to be in its bundle: it
   can't load anything. For engines built with Emscripten, `ProjectFiles` in
   `workers/emscripten-files.ts` mounts the project and finds what changed.
4. **Write the trusted half** in `src/runtime/engines/lua.ts`. It exports an
   `engine` with `execute(run, services)`: prepare the sandbox, start the worker,
   answer its requests. `sql.ts` is the shortest example. Treat every request as
   hostile input.
5. **Describe it** in `src/runtime/catalog.ts`, with its limitations in plain
   words. They are shown to users. Add the id to `RuntimeId` in
   `src/runtime/types.ts` and the extension to `src/editor/languages.ts`.
6. **Test it** in `tests/e2e/runtime/lua.spec.ts`: output, exit codes, errors with
   the right line, input, files, an endless loop, a flood of output.
7. **Name it** in `THIRD_PARTY_NOTICES.md` and in this file.

Two switches in the worker's `WorkerSpec` make it fast: `standby` starts the next
worker in advance, and `builds` lets the engine prepare something once per
session, the way Python makes its memory picture.

## Updating Pyodide

The package list has to match the engine:

```sh
npm install pyodide@latest
curl -o build/pyodide-packages.json \
  https://cdn.jsdelivr.net/pyodide/v<version>/pyc/pyodide-lock.json
npm test
```

A test compares the list with the one inside the npm package. DuckCode uses
Pyodide's precompiled variant of the packages (`pyc`), because `import matplotlib`
takes a quarter of the time with it.

## Tests

```sh
npm test                                                        # logic, in Node.js
npx playwright install chromium firefox webkit                  # once
npx playwright test -c tests/harness/playwright.config.ts       # real browsers
npx playwright test -c tests/harness/playwright.config.ts runtime/python --project=firefox
```

The browser tests use `tests/harness/`, a page without interface that is built for
production with the same plugins and policies as DuckCode. `HARNESS_PORT` gives a
second test run a server and a build folder of its own. The package tests need an
internet connection.

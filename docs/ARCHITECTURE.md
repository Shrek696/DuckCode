# Architecture

DuckCode is a static website. There is no server part: everything below happens
in one browser tab, and all state lives in that browser. This document explains
how the pieces fit together. Two companions go deeper:
[SECURITY.md](SECURITY.md) covers the sandbox, [RUNTIMES.md](RUNTIMES.md) the
languages.

## The big picture

```mermaid
flowchart LR
  subgraph app["App origin (trusted)"]
    ui["Interface<br/>src/app, src/workbench, src/ui"]
    editor["Editor<br/>src/editor"]
    fs["File system<br/>src/vfs"]
    term["Terminal<br/>src/terminal"]
    manager["Runtime manager<br/>src/runtime"]
    helpers["Helper workers<br/>search, ZIP, bundler, formatters"]
    db[("IndexedDB")]
  end
  subgraph runner["runner.html (opaque origin)"]
    host1["Host page"] --> worker["One fresh worker<br/>per run"]
  end
  subgraph preview["preview.html (opaque origin)"]
    host2["Host page"] --> page["The user's page"]
  end
  ui --> fs
  editor <--> fs
  term <--> fs
  fs --> db
  ui --> term --> manager
  manager <-- "message port,<br/>validated" --> host1
  ui <-- "message port,<br/>validated" --> host2
  ui --> helpers
```

The rule behind the picture: **code written by the user, or imported by the
user, never runs in the app's origin.** It gets a copy of the project's files and
sends back a list of changes.

## Source map

| Folder | What it does | Knows about |
| --- | --- | --- |
| `src/shared` | Types used by every layer | Nothing |
| `src/vfs` | Paths, the in-memory file system, IndexedDB, projects, bin and backups | `shared` |
| `src/runtime` | Runtime manager, catalog of languages, bundler | `shared`, `vfs`, `sandbox` |
| `src/sandbox` | Everything that runs on the untrusted side, the message protocol and its validation, the policies | `shared` |
| `src/preview` | The preview session | `shared`, `sandbox`, bundler |
| `src/terminal` | The virtual shell | `vfs`, `runtime` |
| `src/archive`, `src/github` | ZIP files and public repositories | `shared`, `vfs/paths` |
| `src/editor` | Monaco: languages, colours, documents, formatting, language services | `vfs`, `settings`, `design` |
| `src/search` | Search in files and fuzzy matching | `vfs` |
| `src/design`, `src/brand`, `src/ui` | Themes, the duck, and the components everything is built from | Nothing above them |
| `src/workbench` | The workspace: panes, explorer, tabs, panels, status bar | All of the above |
| `src/app` | Start page, dialogs, commands, and the glue between the parts | All of the above |
| `build` | Vite plugins: sandbox pages, runtime files, the app's policy | `src/sandbox/policy.ts` |

Each feature module has a `types.ts` with its contract. The interface and the
terminal only see those contracts, which is what makes adding a language or
replacing the preview a local change.

## Starting up

`index.html` paints the right background and the duck before any script has
loaded. `src/main.tsx` checks that the browser has what DuckCode needs, applies
the settings and shows the start page. Everything else is loaded when it is
needed:

| Loaded when | What |
| --- | --- |
| The page opens | Start page, dialogs on demand, file system |
| A project opens | The workspace |
| The first file opens | Monaco, then the grammar and the language service of that file |
| The terminal is first shown or used | xterm.js |
| A program first runs | The engine of that language, once. After that it comes from the cache |

The address is `#/project/<id>`, so a reload or a bookmark leads back to the same
project.

## Files and projects

`MemoryFs` holds one project in memory and answers synchronously. That is the
reason why the terminal, the explorer, the editor and the search can't disagree:
there is one truth, and it is always there. `PersistentFs` extends it with
write-behind storage. Changes are collected for a quarter of a second as "this
subtree is gone" and "this path changed" and then written in one transaction, so
the database never holds half of an operation. If the browser refuses to store
something, the changes stay in memory and in the queue, and the status bar and a
message say so.

`src/vfs/paths.ts` is the only place that turns text into a path. `resolvePath`
is for what people type. `sanitizeUntrustedPath` is for names from archives,
repositories, dropped folders and programs: it refuses to climb out, absolute
paths, drive letters and invisible control characters.

The IndexedDB database `duckcode` has five stores:

| Store | Key | Content |
| --- | --- | --- |
| `projects` | id | Name, dates, where it came from, whether its code may run, settings |
| `files` | project and path | Content as text or bytes |
| `bin` | id | Deleted files and folders, for 30 days |
| `backups` | id | Snapshots: made by hand, or before files are replaced |
| `workspaces` | project | Open tabs, cursors, panel sizes, breakpoints |

Settings and the last panel sizes are in `localStorage`. Deleting never erases at
once: files go to the bin, projects are marked and stay restorable for 30 days,
and replacing files from an import, a search or a backup takes a snapshot first.
A Web Lock notices when the same project is open in a second tab.

## The editor

Monaco is used as an engine, not as a finished product. DuckCode picks the
modules it needs, brings its own colours, menus and palette, and keeps one editor
per group: changing tabs swaps the model.

- **Documents** (`src/editor/documents.ts`) are the text buffers. Edits reach the
  file system 0.6 seconds after typing stops. Changes made by programs or the
  terminal flow back into the buffer, and only the part that differs is replaced,
  so cursors and undo survive.
- **Colours** come from TextMate grammars, the same kind VS Code uses, through
  Monaco's encoded tokens. The tokenizer works with a theme of markers instead of
  colours, so changing the theme swaps a table and doesn't read any file again.
- **One TypeScript service** serves `.js`, `.jsx`, `.ts` and `.tsx`. It knows
  every script of the project, not only the open ones, which makes imports,
  renames and errors work across files. It reads the project's `tsconfig.json`.
- **Python** is checked and formatted by Ruff, compiled to WebAssembly. There is
  no type inference, and completions are limited to built-ins, module names and
  the words in the file.
- **SQL** completions include the tables and columns of the open database.
- **Formatting** uses Prettier, Ruff and SQL Formatter in workers, and follows a
  `.prettierrc` if there is one.

`src/editor/languages.ts` lists every language with what the editor can do for
it. Whether a language can be *run* is a different question that only the runtime
manager answers, and the interface keeps the two apart.

## The workspace

`src/workbench/layout-model.ts` holds the rules for tabs and groups as pure
functions: temporary tabs, what shows after closing one, splitting, dragging,
following renamed files. `src/workbench/workspace.ts` keeps the current state in a
Zustand store and saves it per project.

Every action is one entry in `src/app/commands.ts` with its name, group, shortcut
and condition. The menus, the palette, the shortcut reference and the keyboard
all read that list, so they can't contradict each other.

## Running code

```mermaid
sequenceDiagram
  participant You
  participant Run as Run button
  participant T as Terminal
  participant M as Runtime manager
  participant W as Sandboxed worker
  You->>Run: Ctrl+Enter
  Run->>Run: save, pick page or program
  Run->>T: types "python main.py"
  T->>M: run(files, limits, input)
  M->>M: imported project? ask once
  M->>W: engine, copy of the files
  W-->>T: output, errors, tables, pictures
  W-->>T: changed files, checked again
  T-->>You: result, exit code
```

The Run button types a command into the terminal instead of having a path of its
own, so input works and there is one way in which programs run. The Output panel,
the Problems panel and the status bar follow the same run through its events.
`src/app/run-target.ts` decides what "Run" means: the open file, the page that
uses it, or the project's main program.

## Themes

`src/design/themes.ts` defines each theme once. The interface gets CSS variables
from it, Monaco a theme and a colour table, and the terminal its palette. To add a
theme, add an entry there; the settings, the menu and the previews pick it up.

The look follows the logo. Its colours are measured from the original artwork.
Things that hang down have the shape of the sunglasses, straight on top and round
below. Run and Stop are the two lenses. The line between code and output is
water: still, until something runs.

## Limits

| What | Limit | Where |
| --- | --- | --- |
| One file | 64 MB | `FS_LIMITS` |
| One project | 512 MB, 20,000 files | `FS_LIMITS` |
| ZIP import | 100 MB packed, 256 MB unpacked, 10,000 entries | `ARCHIVE_LIMITS` |
| Search | 5,000 matches, files up to 4 MB, 10 seconds | `src/search` |
| TypeScript's view of a project | 500 scripts, 4 MB | `src/editor/documents.ts` |
| A program | 5 minutes unless changed in the settings, 2 million characters of output | `DEFAULT_LIMITS` |

How much a browser stores for one site differs. DuckCode asks for persistent
storage, shows how much is used in the settings, and can export every project at
any time.

## Browsers

DuckCode needs a current desktop version of Chrome, Edge, Firefox or Safari. It
checks for IndexedDB, workers, WebAssembly, dialogs and popovers at the start and
says what is missing. Typing into a running Python program and the Python
debugger need JavaScript Promise Integration; where a browser doesn't have it,
those two features are not offered.

## Building and testing

```sh
npm ci
npm run dev        # development server on port 5173
npm run build      # static site in dist/
npm run preview    # serves dist/ on port 4173
npm run typecheck
npm test           # unit tests
```

The build uses relative addresses, so `dist/` works from any folder on any static
host. `build/sandbox-pages.ts` bundles the sandbox scripts and pins them by hash
in their policies, `build/runtime-assets.ts` copies the engines out of their npm
packages with checksums, and `build/app-security.ts` adds the app's own policy.

<div align="center">

<img src="public/brand/duck-original.png" alt="The DuckCode duck, a yellow duck with sunglasses" width="170">

# DuckCode

**Your next great idea starts here.**

A free code editor that runs in your browser and really runs your code.<br>
No account, no server, no tracking.

[![License: MIT](https://img.shields.io/badge/license-MIT-fde20e?labelColor=04062f)](LICENSE)
[![Tests](https://github.com/Shrek696/DuckCode/actions/workflows/ci.yml/badge.svg)](https://github.com/Shrek696/DuckCode/actions/workflows/ci.yml)

</div>

![The DuckCode workspace with a TypeScript project, its files on the left and the terminal below the code](docs/screenshots/ide-workspace.png)

DuckCode is a static website. Your projects stay in your browser's storage, and
programs run on your own computer, in a sandbox, with real language engines
compiled to WebAssembly. What can't run in a browser is for editing only, and
DuckCode says so instead of pretending.

## What you can do with it

- **Write** with a real editor: highlighting for more than 30 languages, tabs, up
  to three editors side by side, multiple cursors, folding, a minimap, completions
  and go to definition for web languages, checks and formatting for Python.
- **Run** programs with one button or in the terminal, see exactly which line went
  wrong, and stop anything, endless loops included.
- **Preview** web pages while you type, at desktop, tablet and phone sizes, with
  their console and errors.
- **Query** SQLite databases and get tables you can sort, copy and save as CSV.
- **Organise** several projects with folders, drag and drop, search and replace
  across files, a bin that keeps deleted files for 30 days, and backups.
- **Bring code in** from a ZIP file, a folder or a public GitHub repository, and
  take everything out again as a ZIP at any time.
- **Make it yours** with four themes, eight code fonts and shortcuts you already
  know. `Ctrl+Shift+P` finds every command.

## Languages

<!-- languages:start -->
| Runs in your browser | How |
| --- | --- |
| HTML, CSS, JavaScript | Live preview with several pages, modules, images and fonts |
| JavaScript, TypeScript | The browser's own engine, bundled by esbuild. Not Node.js |
| Python 3.14 | CPython on WebAssembly (Pyodide), with NumPy, pandas, Matplotlib and about 290 other packages |
| SQL | SQLite, in a temporary database or a file of your project |

**For editing only:** Rust, Go, Java, C#, PHP, C, C++, Kotlin, Swift, Ruby, Lua, Dart, R, Bash,
PowerShell and others are highlighted, but DuckCode doesn't run them and never
pretends to. [docs/RUNTIMES.md](docs/RUNTIMES.md) says why, and lists what each
running language can and can't do.
<!-- languages:end -->

## Screenshots

| | |
| --- | --- |
| ![](docs/screenshots/welcome-screen.png) The start page with recent projects and templates | ![](docs/screenshots/html-css-js-live-preview.png) A web page and its live preview |
| ![](docs/screenshots/python-terminal-output.png) Python reads a CSV file and prints a chart | ![](docs/screenshots/sql-query-results.png) SQL results next to the database |
| ![](docs/screenshots/split-editor.png) Two files side by side | ![](docs/screenshots/command-palette.png) Every command in one place |
| ![](docs/screenshots/file-explorer.png) Files and folders of a bigger project | ![](docs/screenshots/themes-and-settings.png) Four themes and all settings |

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
git clone https://github.com/Shrek696/DuckCode.git
cd DuckCode
npm ci
npm run dev
```

Then open <http://localhost:5173>.

To host it, build the static site and put the `dist` folder on any web server. All
addresses are relative, so a subfolder works too.

```sh
npm run build
npm run preview   # look at the result on http://localhost:4173
```

## How it works

The editor is [Monaco](https://github.com/microsoft/monaco-editor) with TextMate
grammars. Projects live in an in-memory file system that is written to IndexedDB in
the background, so the editor, the terminal, the search and your programs always see
the same files. Each language is an engine behind one small contract, loaded when it
is first used.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the parts and
[docs/RUNTIMES.md](docs/RUNTIMES.md) the languages, including how to add one.

## Security

Code that you write or import never runs in DuckCode's own page. Programs and web
previews run in sandboxed frames with an origin of their own. They get a copy of one
project's files and nothing else: no other project, no storage, no network unless you
turn it on for that project. Every program gets a fresh worker that is terminated when
you press Stop. Imported projects don't run anything until you agree.

No sandbox is perfect. [docs/SECURITY.md](docs/SECURITY.md) lists what this one
guarantees, how it is tested and where its limits are.

## Privacy

There is no server that could receive your code, no account, no analytics and no
cookies. DuckCode contacts another host in two cases only: `api.github.com` and
`raw.githubusercontent.com` when you import a repository, and `cdn.jsdelivr.net` when a
Python program imports a package such as NumPy.

Your projects are in this one browser on this one computer. Clearing the site's data
erases them, so export what you want to keep.

## Good to know

<!-- limits:start -->
- DuckCode is made for desktop browsers. Current versions of Chrome, Edge, Firefox and
  Safari work, phones don't.
- The terminal is a shell for your project's files, not a system shell. There is no
  `npm`, no `git` and no access to your computer.
- Repositories can be imported, not pushed. Private ones can't be reached.
- The first run of a language downloads its engine, 13 MB for Python or JavaScript and
  less than 1 MB for SQL. After that it comes from the browser's cache.
- A project can hold 20,000 files and 512 MB, a single file 64 MB. How much fits in total
  depends on the browser.
<!-- limits:end -->

## Built with

React, TypeScript and Vite for the interface, Monaco and xterm.js for the editor and
the terminal, Pyodide, SQLite and esbuild for running code, Ruff and Prettier for
checking and formatting. All of them and their licences are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

The code is available under the [MIT license](LICENSE). The duck and the DuckCode name
are not part of it, see [public/brand/LICENSE.md](public/brand/LICENSE.md).

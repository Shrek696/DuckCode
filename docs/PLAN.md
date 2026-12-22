# DuckCode implementation plan

Shared by the agents that build DuckCode. It is the single place for ownership,
boundaries and decisions while the work is in progress. The finished state is
described in `ARCHITECTURE.md`, `SECURITY.md` and `RUNTIMES.md`.

## Product in one paragraph

DuckCode is a free, private IDE that runs in a desktop browser. It has no
server. Projects live in the browser's own storage, and code really runs: in a
sandbox on the same machine, with real language engines compiled to WebAssembly.
What can't run is labelled editor-only and never simulated.

## Ownership

One owner per path. Need a change in someone else's part? Ask the owner, or the
lead, and don't edit it yourself.

| Owner | Paths | Harness port |
| --- | --- | --- |
| **Lead**: architecture, design, integration, publication | `index.html`, `package.json`, `vite.config.ts`, `tsconfig.json`, `src/main.tsx`, `src/app/`, `src/ui/`, `src/design/`, `src/brand/`, `src/editor/`, `src/vfs/`, `src/search/`, `src/workbench/`, `src/settings/`, `src/templates/`, `public/`, `dev/`, `tests/unit/{vfs,search,editor,workbench}/`, `docs/ARCHITECTURE.md`, `docs/screenshots/`, `README.md` | |
| **Runtime**: sandbox core, JavaScript, TypeScript, Python, SQL, debugger | `build/`, `src/runtime/`, `src/sandbox/` except the parts below, `tests/harness/`, `tests/unit/{runtime,sandbox}/`, `tests/e2e/runtime/{assets,javascript,python*,sql*,debug*}.spec.ts`, `tests/e2e/security/runner*.spec.ts`, `docs/SECURITY.md`, `docs/RUNTIMES.md`, `THIRD_PARTY_NOTICES.md`, `.github/` | 4183 |
| **Terminal**: shell, ZIP archives | `src/terminal/`, `src/archive/`, `tests/unit/{terminal,archive}/`, `tests/e2e/runtime/{terminal,archive}*.spec.ts` | 4283 |
| **GitHub**: import of public repositories | `src/github/`, `tests/unit/github/`, `tests/e2e/runtime/github*.spec.ts` | 4883 |
| **Preview**: web pages | `src/preview/`, `src/sandbox/preview/`, `tests/unit/preview/`, `tests/e2e/{runtime,security}/preview*.spec.ts` | 4383 |
| **PHP** | `src/runtime/engines/php*`, `src/sandbox/workers/php/`, `tests/e2e/runtime/php*.spec.ts` | 4483 |
| **C and C++**, verdict on Go, Java, Rust, C# | `src/runtime/engines/clang*`, `src/sandbox/workers/wasi/`, `tests/e2e/runtime/clang*.spec.ts` | 4783 |
| **Interface tests**: editor, files, search, palette, running | `playwright.config.ts`, the other files in `tests/e2e/ui/`, and fixes of clear bugs in the lead's paths | app 4583 |
| **Accessibility and themes** | `tests/e2e/ui/{themes,settings,layout,accessibility}.spec.ts`, and fixes of clear bugs in the lead's paths | app 4683 |
| **Shared contracts** (change only by agreement with the lead) | `src/shared/types.ts`, `src/*/types.ts` | |

Three files are touched by several owners: `src/runtime/catalog.ts`,
`build/runtime-assets.ts` and `tests/harness/main.ts`. Read them again right
before editing, keep the edit small and commit it at once.

## Working rules

- Everybody works in the same folder on `main`. Commit often, always by explicit
  path: `git add -- <paths> && git commit -m "..." -- <paths>`. Never
  `git add -A`, never stash, reset, rebase, switch branches or push.
- The shared folder has to keep compiling. Leave half-finished code only in files
  nobody else imports yet.
- Heavy commands (builds, Playwright, `tsc`) go through the queue, so that at
  most two run at a time on this computer. Use at most two Playwright workers
  and split long suites into parts that finish in about a minute.
- Use your own harness port: `HARNESS_PORT=4283 npx playwright test -c
  tests/harness/playwright.config.ts ...`. It gives you your own build folder.
- Never stop a process you did not start.
- New dependencies: only with a licence that allows redistribution, and tell the
  lead. Install with `npm install --no-audit --no-fund <name>`.

## Trust boundaries

```
app origin, trusted                      opaque origin, untrusted
┌───────────────────────────────┐        ┌──────────────────────────────────┐
│ UI · editor · VFS · terminal  │ port   │ runner.html  (sandbox=allow-scripts)
│ IndexedDB, settings, GitHub   │◄──────►│   └ one fresh worker per run     │
│ fetches runtime files         │        │     JS · Python · SQL · PHP · C  │
│ trusted workers: search, zip, │        ├──────────────────────────────────┤
│ bundler, formatters           │ port   │ preview.html (sandbox=allow-scripts)
│                               │◄──────►│   └ srcdoc frame with the page   │
└───────────────────────────────┘        └──────────────────────────────────┘
```

1. User code never runs in the app's origin, nor in one of its workers.
2. The sandbox gets a copy of one project's files and the runtime's bytes. It
   has no storage, no cookies, no network (`connect-src 'none'`) and no handle
   on anything else. Changes come back as a list and are validated again.
3. Every message that crosses a boundary is validated on arrival. The app only
   listens to ports it created.
4. Stopping never depends on the program's cooperation: the worker is
   terminated, and if the host doesn't answer, the whole frame goes.
5. Imported projects run nothing until the user agrees.
6. A sandbox page refuses to work when it is opened outside a sandbox.

## Decisions

| # | Decision | Why |
| --- | --- | --- |
| 1 | Static site, no backend, `base: './'` | Free to host anywhere, nothing to operate, nothing to leak |
| 2 | Vite, React, TypeScript, plain CSS with design tokens | Fast builds, and full control over a bespoke look |
| 3 | Monaco as the editor engine, TextMate grammars for colours | Real TypeScript, HTML, CSS and JSON language services, and highlighting people know |
| 4 | Runtimes are served from DuckCode's own origin | Running code causes no third-party request. Only optional Python packages come from jsDelivr, after a notice |
| 5 | The app fetches runtime bytes and passes them into the sandbox | The sandbox itself never needs network permission |
| 6 | A new worker for every run, the next one started in advance | Clean state each time without paying for start-up |
| 7 | The Run button types a command into the terminal | One path for running code, and stdin just works. The Output panel is the structured record of the same run |
| 8 | The file system is synchronous in memory and persisted behind the scenes | Terminal, explorer, editor and search always agree |
| 9 | Deleting moves to a recovery bin, risky operations take a snapshot first | Data loss needs a safety net, not only a dialog |
| 10 | Debugging exists only where it is real: Python through `sys.settrace` with JavaScript Promise Integration | No pretend breakpoints |

## Entry points

```ts
import { createRuntimeManager } from 'src/runtime';     // () => RuntimeManager
import { createPreviewSession } from 'src/preview';     // () => PreviewSession
import { createTerminal } from 'src/terminal';          // (host, appearance) => TerminalSession
import { readZip, writeZip } from 'src/archive';
import { parseRepoUrl, getRepo, listBranches, planImport, downloadImport } from 'src/github';
import { MemoryFs } from 'src/vfs/memory-fs';           // implements ProjectFs
import { resolvePath, sanitizeUntrustedPath } from 'src/vfs/paths';
```

## Phases

1. Foundation: contracts, design system, welcome screen, IDE frame, editor.
2. Workspace: file system, explorer, persistence, tabs, search, import, export.
3. Runtimes: JavaScript, TypeScript, Python, SQL, preview, terminal, isolation.
4. Advanced: debugging, GitHub import, palette, themes, settings, PHP, C, C++.
5. Quality: unit, browser and security tests, performance, visual review.
6. Publication: screenshots, documentation, README, repository audit, release.

## Quality bar

- Nothing is advertised that doesn't work. Editor-only means editor-only.
- A test counts as passed only when it ran. Numbers in the docs were measured.
- Text in the interface: plain verbs, sentence case, no emoji, no apologies.
- Comments say why, not what. Code reads well without them.

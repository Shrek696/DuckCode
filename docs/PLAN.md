# DuckCode implementation plan

Shared by the two agents that build DuckCode. It is the single place for
ownership, boundaries and decisions while the work is in progress. The finished
state is described in `ARCHITECTURE.md`, `SECURITY.md` and `RUNTIMES.md`.

## Product in one paragraph

DuckCode is a free, private IDE that runs in a desktop browser. It has no
server. Projects live in the browser's own storage, and code really runs: in a
sandbox on the same machine, with real language engines compiled to WebAssembly.
What can't run is labelled editor-only and never simulated.

## Ownership

One owner per path. Need a change in the other half? Ask, don't edit.

| Owner | Paths |
| --- | --- |
| **Agent 1**, architect and design | `index.html`, `package.json`, `vite.config.ts`, `tsconfig.json`, `playwright.config.ts`, `src/main.tsx`, `src/app/`, `src/ui/`, `src/design/`, `src/brand/`, `src/editor/`, `src/vfs/`, `src/search/`, `src/workbench/`, `src/settings/`, `src/templates/`, `public/`, `tests/unit/{vfs,search,editor,workbench}/`, `tests/e2e/ui/`, `docs/ARCHITECTURE.md`, `docs/screenshots/`, `README.md` |
| **Agent 2**, runtime and security | `build/`, `src/sandbox/`, `src/runtime/`, `src/preview/`, `src/terminal/`, `src/archive/`, `src/github/`, `tests/unit/{runtime,preview,terminal,archive,github,sandbox}/`, `tests/e2e/{runtime,security}/`, `tests/harness/`, `docs/SECURITY.md`, `docs/RUNTIMES.md`, `THIRD_PARTY_NOTICES.md`, `.github/` |
| **Shared contracts** (change only by agreement) | `src/shared/types.ts`, `src/*/types.ts` |

Git: both agents commit on `main`, always by explicit path
(`git add -- <paths> && git commit -m "..." -- <paths>`), never `git add -A`.
Dev servers: Agent 1 uses port 5173 and 4173, Agent 2 uses 5183 and 4183.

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
| 3 | Monaco as the editor engine | Real TypeScript, HTML, CSS and JSON language services |
| 4 | Runtimes are served from DuckCode's own origin | Running code causes no third-party request. Only optional Python packages come from jsDelivr, after a notice |
| 5 | The app fetches runtime bytes and passes them into the sandbox | The sandbox itself never needs network permission |
| 6 | A new worker for every run, the next one started in advance | Clean state each time without paying for start-up |
| 7 | The Run button types a command into the terminal | One path for running code, and stdin just works. The Output panel is the structured record of the same run |
| 8 | The file system is synchronous in memory and persisted behind the scenes | Terminal, explorer, editor and search always agree |
| 9 | Deleting moves to a recovery bin, risky operations take a snapshot first | Data loss needs a safety net, not only a dialog |
| 10 | Debugging exists only where it is real: Python through `sys.settrace` with JavaScript Promise Integration | No pretend breakpoints |

## Entry points each half provides

```ts
// Agent 2
import { createRuntimeManager } from 'src/runtime';     // () => RuntimeManager
import { createPreviewSession } from 'src/preview';     // () => PreviewSession
import { createTerminal } from 'src/terminal';          // (host, appearance) => TerminalSession
import { readZip, writeZip } from 'src/archive';
import { parseRepoUrl, getRepo, listBranches, planImport, downloadImport } from 'src/github';

// Agent 1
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

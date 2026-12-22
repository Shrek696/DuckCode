# Security

DuckCode runs programs that nobody has reviewed: your own, and those in projects
you import. This document says what protects you, what doesn't, and how it is
tested.

**Found a hole?** Please report it privately through "Report a vulnerability" in
the Security tab of the repository, not in a public issue.

## What is protected from whom

A hostile program, page, archive or repository should not be able to

- read or change your other projects, settings, or anything else stored for
  DuckCode's address,
- read or change files on your computer,
- send anything to the internet, unless you switched network access on for that
  project,
- run at all in an imported project before you agree,
- keep running after you stop it.

DuckCode has no server and no accounts, so there is no password, token or upload
that could leak.

## The boundary

The browser's origin model does the work. DuckCode's own pages have your site's
origin, with IndexedDB and everything in it. Programs live in frames with
`sandbox="allow-scripts"` and **without** `allow-same-origin`. Such a frame gets an
origin of its own that nothing else shares, so storage, cookies and the
surrounding page are out of reach, whatever the program does.

The web preview's frame also has `allow-forms` and `allow-modals`, because pages need
`submit` events and `alert`. Its forms still can't send anything (`form-action 'none'`),
and `base-uri` names one address that can't exist, `https://preview.invalid`, so that
relative addresses resolve as they would on a web server.

| Layer | What it does | Where |
| --- | --- | --- |
| Sandboxed frame | Separate origin. No popups, no downloads, no navigation of the tab | `src/sandbox/runner-frame.ts` |
| Policy of that frame | `connect-src 'none'`. Scripts only from the host page and from memory. Workers inherit it | `src/sandbox/policy.ts` |
| One worker per run | Nothing survives a run. Stopping terminates the worker; if the frame doesn't answer, the frame goes | `src/sandbox/runner/host.ts` |
| Closed doors | Storage, other workers and the direct line to the host page are removed before a program starts | `src/sandbox/workers/kernel.ts` |
| Private ports | DuckCode creates every message channel and ignores all other messages | `src/sandbox/runner-frame.ts` |
| Validation | Messages are rebuilt field by field, with limits. Paths can't leave the project, pictures have to be PNG files of a sane size | `src/sandbox/validate.ts` |
| Output limit | Counted twice: in the program's worker, and in one that the program can't reach | `src/sandbox/runner/relay.ts` |
| Copies, not access | A program gets a copy of one project. Its changes come back as a list | `src/vfs/memory-fs.ts` |

A sandbox page checks its own origin and does nothing when it is opened directly or
embedded without the sandbox.

The program and DuckCode's code around it share a worker, so a determined program
can take over that worker and send any message it likes. The design expects this:
everything that matters is decided on the other side of the port.

## DuckCode's own page

The production build carries a Content Security Policy. Scripts come only from the
site itself, `eval` and inline scripts are off, plugins and form submissions too.
Connections are possible to four places:

| Address | When |
| --- | --- |
| The site itself | Always |
| `cdn.jsdelivr.net` | A Python program imports a package |
| `api.github.com`, `raw.githubusercontent.com` | You import a repository |

There is no analytics and no error reporting. The policy sits in a `<meta>` tag, so
it works on any host. If yours lets you set headers, add
`Content-Security-Policy: frame-ancestors 'none'`, which a tag can't express.

Engine files and Python packages are used only if size and SHA-256 match a list
that is part of the build.

## Network access

It is off for every project until you switch it on in the project's settings. Then
programs use a second page whose policy allows `https:` and `wss:`, and **that
project's files can be sent anywhere**. Other projects stay out of reach. Turn it on
only for code you trust. Rules of the web still apply, so many servers refuse
requests from a page.

## Imported projects

ZIP files, folders and repositories start as "not trusted". Editing and reading
work. The first run or preview asks for your consent, once per project. Names in
archives and repositories go through `sanitizeUntrustedPath`, which refuses `..`,
absolute paths, drive letters and invisible characters.

## What remains possible

No sandbox is perfect. This one doesn't protect against

- **Load.** A program can use a full processor core and a lot of memory. The time
  limit and the Stop button end that, but a tab can still run out of memory. Your
  files are stored as you type, so little is lost.
- **Bugs in the browser.** The boundary is as good as the browser's own. Keep it up
  to date.
- **Side channels.** Programs can measure time and guess things about your
  computer, such as its speed, language and screen.
- **What you do with the result.** A program can write a malicious file into its
  project. DuckCode won't run it, but your computer might after an export.
- **Whoever hosts the site.** A DuckCode from an address you don't trust can do
  anything with what you type into it. Host it yourself if that matters.
- **Other people at your computer.** Projects are stored unencrypted in the browser
  profile.

## How it is tested

`tests/e2e/security/` runs attacks in Chromium, Firefox and WebKit against a
production build:

- reach storage, cookies, the parent page and other workers;
- reach a local test server through fetch, XHR, WebSocket, EventSource, WebTransport,
  WebRTC, imports, beacons and fonts. The server's log decides, not the program;
- take over the message channel and send forged files, paths, pictures and phases;
- post messages from elsewhere on the page;
- open a sandbox page directly, and embed it without a sandbox;
- remove the sandbox while a program runs;
- damage, swap or withhold engine files and Python packages.

`tests/e2e/runtime/` covers endless loops, floods of output and consent.
`tests/unit/sandbox/` covers the validators.

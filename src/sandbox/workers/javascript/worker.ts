import type { ConsoleLevel } from '../../../runtime/types';
import { serveEngine, type BaseConfig, type Program } from '../kernel';
import { Activity, trackConnections, trackPromises, trackTimers } from './activity';
import { createConsole } from './console';
import { completeCrypto } from './crypto';
import { inspect } from './inspect';
import { StackMapper } from './stack';

/** Runs a bundled JavaScript or TypeScript program as an ES module. */
export interface JavaScriptConfig extends BaseConfig {
  /** One self-contained ES module, made by the bundler. */
  code: string;
  sourceMap: string;
  entry: string;
  args: string[];
  network: boolean;
}

/** What `readFile` answers for `fetch('./data.json')`. */
export interface ProjectFileReply {
  content: string | Uint8Array;
  mime: string;
}

/** Finding out where a log came from isn't free. Stop when it's clearly a flood. */
const MAX_LOCATED_LOGS = 2000;
/** How long a module may wait for something that never comes. */
const STUCK_MS = 3000;

const scope = self as unknown as Record<string, unknown>;

serveEngine<JavaScriptConfig>({
  async run(program, config) {
    const url = URL.createObjectURL(new Blob([config.code], { type: 'text/javascript' }));
    const mapper = new StackMapper(url, config.sourceMap);
    const activity = new Activity();

    installConsole(program, mapper);
    installDialogs(program);
    installFetch(program, config, activity);
    completeCrypto(program);
    trackTimers(activity);
    trackPromises(activity);
    trackConnections(activity);
    scope.scriptArgs = [config.entry, ...config.args];

    return new Promise<number>((resolve) => {
      let over = false;
      const finish = (exitCode: number): void => {
        if (over) return;
        over = true;
        resolve(exitCode);
      };
      const fail = (error: unknown, kind: 'Uncaught' | 'Uncaught (in promise)'): void => {
        if (over) return;
        reportError(program, mapper, error, kind);
        finish(1);
      };
      self.addEventListener('error', (event) => {
        event.preventDefault();
        fail(event.error ?? new Error(event.message), 'Uncaught');
      });
      self.addEventListener('unhandledrejection', (event) => {
        event.preventDefault();
        fail(event.reason, 'Uncaught (in promise)');
      });
      scope.close = () => finish(0);

      let settled = false;
      const main = import(/* @vite-ignore */ url).then(
        () => (settled = true),
        (error: unknown) => {
          settled = true;
          fail(error, 'Uncaught');
        },
      );
      program.started();

      void main.then(() => activity.idle()).then(() => finish(0));
      void activity.idle(STUCK_MS).then(() => {
        if (settled || over) return;
        program.stderr('The program ended while a top-level await was still waiting for a promise that never settled.\n');
        finish(13);
      });
    });
  },
});

function installConsole(program: Program, mapper: StackMapper): void {
  let located = 0;
  const write = (level: ConsoleLevel, message: { plain: string; ansi: string }): void => {
    const location = located++ < MAX_LOCATED_LOGS ? mapper.frames(new Error().stack)[0] : undefined;
    program.emit({
      type: 'console',
      level,
      text: mapper.replaceIn(message.plain),
      ansi: mapper.replaceIn(message.ansi),
      ...(location && { location: { path: location.path, line: location.line, column: location.column } }),
    });
  };
  scope.console = createConsole({
    write,
    clear: () => program.stdout('\u001b[2J\u001b[3J\u001b[H'),
    trace: () =>
      mapper
        .frames(new Error().stack)
        .map(({ name, path, line, column }) => `\n    at ${name ? `${name} (${path}:${line}:${column})` : `${path}:${line}:${column}`}`)
        .join(''),
    options: { renderError: (error) => mapper.render(error) },
  });
}

/**
 * `alert`, `confirm` and `prompt` work like in other JavaScript command line
 * runtimes: they print to the terminal and read lines from the input the
 * program was started with. A worker can't wait for the keyboard.
 */
function installDialogs(program: Program): void {
  let explained = false;
  const ask = (message: string): string | null => {
    program.stdout(message);
    const line = program.stdin.takeLine();
    program.stdout(`${line?.trimEnd() ?? ''}\n`);
    if (line === undefined || line === null) {
      if (!explained) {
        program.stderr('There is no input left for prompt(). Pass it in when you start the program: run main.js < input.txt\n');
        explained = true;
      }
      return null;
    }
    return line.replace(/\r?\n$/, '');
  };
  scope.alert = (message: unknown = '') => program.stdout(`${String(message)}\n`);
  scope.prompt = (message: unknown = '', fallback: unknown = null) =>
    ask(message === '' ? '' : `${String(message)} `) ?? (fallback === null ? null : String(fallback));
  scope.confirm = (message: unknown = '') => /^y(es)?$/i.test(ask(`${String(message)} [y/N] `)?.trim() ?? '');
}

/** `fetch('./data.json')` reads the project's own files. No network involved. */
function installFetch(program: Program, config: JavaScriptConfig, activity: Activity): void {
  const native = self.fetch.bind(self);
  scope.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('project:') || (!/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith('//'))) {
      return activity.track(readProjectFile(program, url));
    }
    if (!config.network && !/^(blob|data):/i.test(url)) {
      return Promise.reject(
        new TypeError(`Can’t reach ${url}: network access is off for this project. You can turn it on in the project’s settings.`),
      );
    }
    return activity.track(native(input, init));
  };
}

async function readProjectFile(program: Program, url: string): Promise<Response> {
  const reply = await program.request<ProjectFileReply | null>('readFile', { url });
  if (!reply) return new Response('Not found', { status: 404, statusText: 'Not Found' });
  return new Response(reply.content as BodyInit, { headers: { 'Content-Type': reply.mime } });
}

function reportError(program: Program, mapper: StackMapper, error: unknown, kind: string): void {
  const isError = error instanceof Error;
  const shown = inspect(error, { renderError: (inner) => mapper.render(inner) });
  program.stderr(`${kind} ${mapper.replaceIn(shown.plain)}\n`);
  const [frame] = isError ? mapper.frames(error.stack) : [];
  if (frame) {
    program.emit({
      type: 'diagnostic',
      diagnostic: {
        path: frame.path,
        line: frame.line,
        column: frame.column,
        severity: 'error',
        message: isError ? `${error.name}: ${error.message}` : shown.plain,
        source: 'JavaScript',
      },
    });
  }
  const hint = isError ? hintFor(error) : null;
  if (hint) program.stderr(`${hint}\n`);
}

/** Points people who run a page's script, or a Node.js one, in the right direction. */
function hintFor(error: Error): string | null {
  const name = /^(?:Can't find variable: )?(\w+)(?: is not defined)?$/.exec(error.message)?.[1];
  if (error.name !== 'ReferenceError' || !name) return null;
  if (['document', 'window', 'localStorage', 'sessionStorage', 'HTMLElement', 'customElements'].includes(name)) {
    return `“${name}” belongs to web pages. Open an HTML file in the preview to run this code there.`;
  }
  if (['process', 'Buffer', '__dirname', '__filename', 'module', 'exports', 'global'].includes(name)) {
    return `“${name}” belongs to Node.js, which can’t run in a browser. Programs here use the standard web APIs.`;
  }
  return null;
}

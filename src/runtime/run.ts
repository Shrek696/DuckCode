import type { Unsubscribe } from '../shared/types';
import type { RunnerFrame, RunningProgram } from '../sandbox/runner-frame';
import type { ProgramCommand, ProgramMessage } from '../sandbox/protocol';
import {
  DEFAULT_LIMITS,
  type DebugController,
  type RunEndReason,
  type RunEvent,
  type RunHandle,
  type RunLimits,
  type RunPhase,
  type RunRequest,
  type RunResult,
} from './types';

/** How a program ended by itself. */
export interface ProgramEnd {
  exitCode: number;
  message?: string;
}

export interface ProgramOptions {
  /** Answers requests of the program, such as reading a project file. */
  onRequest?: (method: string, params: unknown) => unknown;
  /** Sees every event before the listeners do. Return false to swallow it. */
  onEvent?: (event: RunEvent) => boolean | void;
}

/**
 * One run, from the click to the exit code.
 *
 * Engines drive it: they announce phases, start a program in the sandbox and
 * return how it ended. Limits, stopping and the timing of the result are the
 * same for every language and live here.
 */
export class Run implements RunHandle {
  readonly id: string;
  readonly request: RunRequest;
  readonly done: Promise<RunResult>;
  readonly limits: RunLimits;
  debug: DebugController | null = null;

  readonly #listeners = new Set<(event: RunEvent) => void>();
  #backlog: RunEvent[] | null = [];
  #settle!: (result: RunResult) => void;
  #ended = false;
  readonly #abort = new AbortController();

  readonly #createdAt = performance.now();
  #startedAt: number | null = null;
  #program: RunningProgram | null = null;
  #queuedInput: ProgramCommand[] = [];
  readonly #answers = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  #nextQuestion = 1;

  /** The time limit only counts while the program works, not while it waits for the user. */
  #clock: ReturnType<typeof setTimeout> | null = null;
  #clockStartedAt = 0;
  #timeLeft: number;

  /** `observe` sees every event first and doesn't count as a listener. */
  readonly #observe: (event: RunEvent) => void;

  constructor(id: string, request: RunRequest, observe: (event: RunEvent) => void = () => undefined) {
    this.id = id;
    this.request = request;
    this.#observe = observe;
    this.limits = { ...DEFAULT_LIMITS, ...request.limits };
    this.#timeLeft = this.limits.timeMs;
    this.done = new Promise((resolve) => {
      this.#settle = resolve;
    });
  }

  /** Aborted as soon as the run is over, for whatever reason. */
  get signal(): AbortSignal {
    return this.#abort.signal;
  }

  get ended(): boolean {
    return this.#ended;
  }

  /** The program itself is running, start-up is over. */
  get started(): boolean {
    return this.#startedAt !== null;
  }

  on(listener: (event: RunEvent) => void): Unsubscribe {
    this.#listeners.add(listener);
    const backlog = this.#backlog;
    this.#backlog = null;
    if (backlog) for (const event of backlog) listener(event);
    return () => this.#listeners.delete(listener);
  }

  emit(event: RunEvent): void {
    if (this.#ended) return;
    this.#observe(event);
    if (this.#backlog) this.#backlog.push(event);
    else for (const listener of [...this.#listeners]) listener(event);
  }

  phase(phase: RunPhase, detail?: string): void {
    this.emit({ type: 'phase', phase, ...(detail !== undefined && { detail }) });
  }

  write(text: string): void {
    this.#input({ type: 'stdin', text });
  }

  closeStdin(): void {
    this.#input({ type: 'stdin-end' });
  }

  stop(): void {
    this.finish('stopped', 130, 'You stopped the program.');
  }

  /** Ends the run. The first call wins; the program is terminated in any case. */
  finish(reason: RunEndReason, exitCode: number, message?: string): void {
    if (this.#ended) return;
    const now = performance.now();
    const startedAt = this.#startedAt ?? now;
    this.#pauseClock();
    const program = this.#program;
    this.#program = null;
    // The last events have to be out before `done` resolves, and nothing after.
    this.#ended = true;
    this.#abort.abort();
    for (const { reject } of this.#answers.values()) reject(new Error('The program has ended.'));
    this.#answers.clear();
    const result: RunResult = {
      exitCode,
      reason,
      durationMs: now - startedAt,
      startupMs: startedAt - this.#createdAt,
      ...(message !== undefined && { message }),
    };
    // A worker that runs wild is gone before anyone is told that it is.
    const settle = (): void => this.#settle(result);
    void (program ? program.kill().then(settle, settle) : Promise.resolve().then(settle));
  }

  /** Runs a program in the sandbox until it ends by itself. */
  execute(frame: RunnerFrame, engine: string, config: object, options: ProgramOptions = {}): Promise<ProgramEnd> {
    const { stdin = '', interactive = false } = this.request;
    return new Promise((resolve) => {
      if (this.#ended) return;
      this.#program = frame.start(engine, { stdin, interactive, ...config }, this.limits.outputChars, {
        message: (message) => this.#receive(message, options, resolve),
        crash: (message) => this.finish('crashed', 139, message),
      });
      for (const command of this.#queuedInput.splice(0)) this.#program.send(command);
    });
  }

  /** Lets go of a finished program, so that the engine can start another one. */
  async release(): Promise<void> {
    const program = this.#program;
    this.#program = null;
    this.#pauseClock();
    await program?.kill();
  }

  /** Asks the running program something, such as the variables of a frame. */
  ask<T>(method: string, params: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.#program) return reject(new Error('No program is running.'));
      const id = this.#nextQuestion++;
      this.#answers.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.#program.send({ type: 'request', id, method, params });
    });
  }

  notify(method: string, params: unknown = null): void {
    this.#program?.send({ type: 'notify', method, params });
  }

  #receive(message: ProgramMessage, options: ProgramOptions, resolve: (end: ProgramEnd) => void): void {
    switch (message.type) {
      case 'started':
        this.#startedAt ??= performance.now();
        this.#resumeClock();
        return this.phase('running');
      case 'end':
        return resolve({ exitCode: message.exitCode, message: message.message });
      case 'output-limit':
        return this.finish(
          'output-limit',
          137,
          `The program printed more than ${this.limits.outputChars.toLocaleString('en')} characters and was stopped.`,
        );
      case 'request':
        return void this.#respond(message.id, message.method, message.params, options);
      case 'response': {
        const answer = this.#answers.get(message.id);
        this.#answers.delete(message.id);
        if (message.ok) answer?.resolve(message.value);
        else answer?.reject(new Error(String(message.value)));
        return;
      }
      case 'stdin-request':
      case 'paused':
        this.#pauseClock();
        break;
      case 'resumed':
        this.#resumeClock();
    }
    if (options.onEvent?.(message) !== false) this.emit(message);
  }

  async #respond(id: number, method: string, params: unknown, options: ProgramOptions): Promise<void> {
    const program = this.#program;
    // Waiting for the app, for a download perhaps, isn't the program's time.
    this.#pauseClock();
    try {
      const value = await options.onRequest?.(method, params);
      program?.send({ type: 'response', id, ok: true, value });
    } catch (error) {
      if (this.#ended) return;
      program?.send({ type: 'response', id, ok: false, value: error instanceof Error ? error.message : String(error) });
    }
    this.#resumeClock();
  }

  #input(command: ProgramCommand): void {
    if (this.#ended) return;
    if (!this.#program) return void this.#queuedInput.push(command);
    this.#program.send(command);
    this.#resumeClock();
  }

  #resumeClock(): void {
    if (this.limits.timeMs === 0 || this.#clock !== null || this.#startedAt === null || this.#ended) return;
    this.#clockStartedAt = performance.now();
    this.#clock = setTimeout(() => {
      this.finish('timeout', 124, `The program was stopped after ${formatLimit(this.limits.timeMs)}, the time limit for one run.`);
    }, this.#timeLeft);
  }

  #pauseClock(): void {
    if (this.#clock === null) return;
    clearTimeout(this.#clock);
    this.#clock = null;
    this.#timeLeft = Math.max(0, this.#timeLeft - (performance.now() - this.#clockStartedAt));
  }
}

function formatLimit(ms: number): string {
  if (ms < 60_000) {
    const seconds = ms / 1000;
    return `${Number(seconds.toFixed(1))} second${seconds === 1 ? '' : 's'}`;
  }
  const minutes = ms / 60_000;
  return `${Number(minutes.toFixed(1))} minute${minutes === 1 ? '' : 's'}`;
}

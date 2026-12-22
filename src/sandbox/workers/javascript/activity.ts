/**
 * Knows when a program is over: its module has settled and nothing it started
 * can still call back. Browsers don't tell, so everything that keeps a program
 * alive is counted: timers, requests, sockets and slow built-in promises.
 */
type AnyFunction = (...args: never[]) => unknown;

/** Quiet time before a program counts as finished. Catches what isn't counted. */
const GRACE_MS = 40;

const nativeSetTimeout = self.setTimeout.bind(self);
const nativeClearTimeout = self.clearTimeout.bind(self);

export class Activity {
  #pending = 0;
  #watchers = new Set<() => void>();

  /** Marks something as pending. Call the result once when it is over. */
  begin(): () => void {
    this.#change(1);
    let over = false;
    return () => {
      if (over) return;
      over = true;
      this.#change(-1);
    };
  }

  track<T>(promise: Promise<T>): Promise<T> {
    const end = this.begin();
    promise.then(end, end);
    return promise;
  }

  /** Resolves once nothing has been pending for a moment. */
  idle(graceMs = GRACE_MS): Promise<void> {
    return new Promise((resolve) => {
      let timer: number | undefined;
      const check = (): void => {
        nativeClearTimeout(timer);
        if (this.#pending > 0) return;
        timer = nativeSetTimeout(() => {
          this.#watchers.delete(check);
          resolve();
        }, graceMs);
      };
      this.#watchers.add(check);
      check();
    });
  }

  #change(by: number): void {
    this.#pending += by;
    for (const check of this.#watchers) check();
  }
}

export function trackTimers(activity: Activity): void {
  const scope = self as unknown as Record<string, AnyFunction>;
  const active = new Map<unknown, () => void>();

  const wrap = (name: 'setTimeout' | 'setInterval', repeats: boolean): void => {
    const native = scope[name]!.bind(self) as (handler: () => void, delay?: number) => number;
    scope[name] = ((handler: unknown, delay?: number, ...args: unknown[]) => {
      const run = typeof handler === 'function'
        ? () => (handler as (...a: unknown[]) => void)(...args)
        : () => (0, eval)(String(handler));
      const id = native(() => {
        try {
          run();
        } finally {
          if (!repeats) release(id);
        }
      }, delay);
      active.set(id, activity.begin());
      return id;
    }) as AnyFunction;
  };
  const release = (id: unknown): void => {
    active.get(id)?.();
    active.delete(id);
  };
  const wrapClear = (name: 'clearTimeout' | 'clearInterval'): void => {
    const native = scope[name]!.bind(self) as (id: unknown) => void;
    scope[name] = ((id: unknown) => {
      native(id);
      release(id);
    }) as AnyFunction;
  };
  wrap('setTimeout', false);
  wrap('setInterval', true);
  wrapClear('clearTimeout');
  wrapClear('clearInterval');
}

/** Built-ins that take their time and answer with a promise. */
export function trackPromises(activity: Activity): void {
  const body = ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text'];
  const targets: [object | undefined, string[]][] = [
    [Response.prototype, body],
    [Request.prototype, body],
    [Blob.prototype, ['arrayBuffer', 'bytes', 'text']],
    [ReadableStreamDefaultReader.prototype, ['read']],
    [WebAssembly, ['compile', 'instantiate', 'compileStreaming', 'instantiateStreaming']],
    [self.crypto.subtle, [
      'decrypt', 'deriveBits', 'deriveKey', 'digest', 'encrypt', 'exportKey',
      'generateKey', 'importKey', 'sign', 'unwrapKey', 'verify', 'wrapKey',
    ]],
  ];
  for (const [target, names] of targets) {
    for (const name of names) {
      const native = (target as Record<string, unknown> | undefined)?.[name];
      if (typeof native !== 'function') continue;
      Object.defineProperty(target, name, {
        configurable: true,
        writable: true,
        value(this: unknown, ...args: unknown[]) {
          return activity.track(Reflect.apply(native, this, args) as Promise<unknown>);
        },
      });
    }
  }
}

/** Connections keep a program alive until they are closed. */
export function trackConnections(activity: Activity): void {
  const scope = self as unknown as Record<string, unknown>;
  for (const name of ['WebSocket', 'EventSource']) {
    const Native = scope[name] as (new (...args: unknown[]) => EventTarget & { close(): void }) | undefined;
    if (!Native) continue;
    scope[name] = class extends Native {
      constructor(...args: unknown[]) {
        super(...args);
        const end = activity.begin();
        this.addEventListener('close', end);
        this.addEventListener('error', end);
        const close = this.close.bind(this);
        this.close = () => {
          close();
          end();
        };
      }
    };
  }
}

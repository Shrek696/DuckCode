/**
 * Requests to one of the app's own helper workers. Starts the worker when it is
 * first needed and again after a crash.
 */
export interface WorkerCall<Request> {
  id: number;
  request: Request;
}

export type WorkerAnswer = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

export class WorkerClient<Request> {
  readonly #create: () => Worker;
  readonly #waiting = new Map<number, { resolve(value: never): void; reject(error: Error): void }>();
  #worker: Worker | null = null;
  #nextId = 1;

  constructor(create: () => Worker) {
    this.#create = create;
  }

  call<Result>(request: Request): Promise<Result> {
    const worker = (this.#worker ??= this.#start());
    return new Promise<Result>((resolve, reject) => {
      const id = this.#nextId++;
      this.#waiting.set(id, { resolve, reject });
      worker.postMessage({ id, request } satisfies WorkerCall<Request>);
    });
  }

  stop(reason = 'The helper was stopped.'): void {
    this.#worker?.terminate();
    this.#worker = null;
    for (const { reject } of this.#waiting.values()) reject(new Error(reason));
    this.#waiting.clear();
  }

  #start(): Worker {
    const worker = this.#create();
    worker.onmessage = ({ data }: MessageEvent<WorkerAnswer>) => {
      const waiter = this.#waiting.get(data.id);
      this.#waiting.delete(data.id);
      if (data.ok) waiter?.resolve(data.value as never);
      else waiter?.reject(new Error(data.error));
    };
    worker.onerror = (event) => this.stop(event.message || 'The helper could not start.');
    return worker;
  }
}

/** The worker's side: answers each request with what `handle` returns. */
export function serve<Request>(handle: (request: Request) => unknown): void {
  self.onmessage = async ({ data }: MessageEvent<WorkerCall<Request>>) => {
    let answer: WorkerAnswer;
    try {
      answer = { id: data.id, ok: true, value: await handle(data.request) };
    } catch (error) {
      answer = { id: data.id, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    self.postMessage(answer);
  };
}

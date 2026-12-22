import type { Program } from '../kernel';

export const DIGESTS = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const;

export interface DigestParams {
  algorithm: string;
  data: Uint8Array;
}

/**
 * Chromium doesn't count sandboxed workers as secure contexts and leaves out
 * parts of `crypto`. This fills in what programs use most.
 */
export function completeCrypto(program: Program): void {
  const { crypto } = self;
  if (!('randomUUID' in crypto)) define(crypto, 'randomUUID', randomUUID);
  if (!('subtle' in crypto)) define(crypto, 'subtle', new Proxy({ digest: digestWith(program) }, onlyDigest));
}

function randomUUID(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

function digestWith(program: Program) {
  return async (algorithm: string | { name: string }, data: ArrayBuffer | ArrayBufferView): Promise<ArrayBuffer> => {
    const name = String(typeof algorithm === 'string' ? algorithm : algorithm.name).toUpperCase();
    if (!DIGESTS.includes(name as (typeof DIGESTS)[number])) {
      throw new DOMException(`Unrecognized algorithm name: ${name}`, 'NotSupportedError');
    }
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
      : new Uint8Array(data).slice();
    return program.request<ArrayBuffer>('digest', { algorithm: name, data: bytes } satisfies DigestParams);
  };
}

const onlyDigest: ProxyHandler<object> = {
  get(target, name) {
    if (name in target || typeof name === 'symbol') return Reflect.get(target, name) as unknown;
    return () =>
      Promise.reject(
        new DOMException(`crypto.subtle.${name}() isn’t available to programs in this browser. Only digest() is.`, 'NotSupportedError'),
      );
  },
};

function define(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, configurable: true, writable: true });
}

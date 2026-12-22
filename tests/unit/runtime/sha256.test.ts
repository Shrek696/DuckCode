import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256, sha256Fallback } from '../../../src/runtime/sha256';

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

describe('sha256', () => {
  it('gives the same digest with and without WebCrypto', async () => {
    for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 100_003]) {
      const data = Uint8Array.from({ length }, (_, i) => (i * 31 + 7) & 255);
      const expected = createHash('sha256').update(data).digest('hex');
      expect(await sha256(data)).toBe(expected);
      expect(hex(sha256Fallback(data))).toBe(expected);
    }
  });
});

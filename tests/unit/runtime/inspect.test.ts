import { inspect as nodeInspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { inspect } from '../../../src/sandbox/workers/javascript/inspect';

class Point {
  x = 1;
  y = 2;
}
class Named extends Map<string, number> {
  label = 'extra';
}
class Tagged {}
Object.defineProperty(Tagged.prototype, Symbol.toStringTag, { value: 'Custom' });
function legacy(this: { a: number }): void {
  this.a = 1;
}
const circular: Record<string, unknown> = { name: 'root', list: [] };
circular.self = circular;
(circular.list as unknown[]).push(circular, { back: circular });
const twice = { shared: 1 };

/** Node.js colours the parts of these separately. The text is still the same. */
const OWN_COLOURS = new Set(['regular expressions', 'function with properties']);

/** Node.js is the reference: people know this format, so it should match exactly. */
const SAME_AS_NODE: Record<string, unknown> = {
  'numbers': [0, -0, 1.5, NaN, Infinity, 10n, 1e21],
  'strings': ['plain', "it's", `both ' and "`, `all ' " and \``, 'line\nbreak\t\\ \u0007 \u007f', ''],
  'other primitives': [true, false, null, undefined, Symbol('tag'), Symbol()],
  'empty containers': [{}, [], new Map(), new Set(), ''],
  'object': { a: 1, 'needs-quotes': 2, 3: 'three', [Symbol('key')]: 4, nested: { b: [1, 2] } },
  'long object': { first: 'a'.repeat(30), second: 'b'.repeat(30), third: 'c'.repeat(30) },
  'deep object': { a: { b: { c: { d: { e: 1 } } } } },
  'deep array': [[[[[1]]]]],
  'three levels on one line': { a: { b: { c: {} } } },
  'array of numbers': Array.from({ length: 27 }, (_, i) => i * 37),
  'array of 101 numbers': Array.from({ length: 101 }, (_, i) => i),
  'array of 250 numbers': Array.from({ length: 250 }, (_, i) => i),
  'array of strings': Array.from({ length: 30 }, (_, i) => 'x'.repeat(i % 7)),
  'array of objects': Array.from({ length: 8 }, (_, i) => ({ id: i, label: `item ${i}` })),
  'uneven strings': ['a', 'b', 'c', 'd', 'e', 'f', 'g'.repeat(60)],
  // eslint-disable-next-line no-sparse-arrays
  'holes': [1, , 3, , , 6],
  'array with properties': Object.assign([1, 2], { note: 'x' }),
  'map': new Map<unknown, unknown>([['a', 1], [{ k: 1 }, [2]], [NaN, new Map([['x', { y: { z: 1 } }]])]]),
  'set': new Set([1, 'two', { three: 3 }]),
  'big set': new Set(Array.from({ length: 130 }, (_, i) => i)),
  'class instance': new Point(),
  'subclass of a built-in': new Named([['a', 1]]),
  'custom tag': new Tagged(),
  'own custom tag': { [Symbol.toStringTag]: 'Mine', a: 1 },
  'null prototype': Object.assign(Object.create(null) as object, { a: 1 }),
  'constructor function': Reflect.construct(legacy, []) as object,
  'functions': [() => 1, function named() {}, async () => {}, function* gen() {}, async function* agen() {}, class {}, class A extends Point {}, Math.max],
  'function with properties': Object.assign(function tool() {}, { version: 1 }),
  'dates': [new Date(0), new Date(NaN)],
  'regular expressions': [/a+/gi, Object.assign(/x/, { extra: true })],
  'accessors': { get a() { return 1; }, set b(_v: number) {}, get c() { return 1; }, set c(_v: number) {} },
  'typed arrays': [new Uint8Array([1, 2, 3]), new Float64Array(2), new BigInt64Array(1)],
  'long typed array': new Uint8Array(300),
  'array buffer': new Uint8Array([1, 2, 255]).buffer,
  'data view': new DataView(new ArrayBuffer(2)),
  'weak collections': [new WeakMap(), new WeakSet()],
  'boxed primitives': [Object(1), Object('text'), Object(true), Object(1n), Object(Symbol('s'))],
  'circular': circular,
  'the same object twice': [twice, twice],
  'arguments of a generator': (function* () { yield 1; })(),
  'nested mix': { list: [new Point(), new Set([new Map([['k', [1, 2, 3]]])])], when: new Date(5) },
  'an object with a long key': { ['k'.repeat(70)]: 1, b: 2 },
  'text in several lines': { message: 'one\ntwo', other: ['three\nfour'] },
  'enumerable accessors on classes': Object.defineProperty({}, 'v', { get: () => 1, enumerable: true }),
};

describe('inspect', () => {
  for (const [name, value] of Object.entries(SAME_AS_NODE)) {
    it(`shows ${name} like Node.js`, () => {
      const { plain, ansi } = inspect(value);
      expect(plain).toBe(nodeInspect(value));
      if (!OWN_COLOURS.has(name)) expect(ansi).toBe(nodeInspect(value, { colors: true }));
    });
  }

  it('respects the depth', () => {
    const value = { a: { b: { c: { d: { e: 1 } } } } };
    for (const depth of [0, 1, 3, Infinity]) {
      expect(inspect(value, { depth }).plain).toBe(nodeInspect(value, { depth }));
    }
  });

  it('shows errors with their stack, cause and extra properties', () => {
    const error = Object.assign(new TypeError('broken', { cause: new Error('root') }), { code: 'E_BROKEN' });
    const renderError = (e: Error): string => `${e.name}: ${e.message}\n    at main (/a.js:1:2)`;
    expect(inspect(error, { renderError }).plain).toBe(
      'TypeError: broken\n    at main (/a.js:1:2) {\n  code: \'E_BROKEN\',\n  [cause]: Error: root\n      at main (/a.js:1:2)\n}',
    );
    expect(inspect({ error: new Error('x') }, { renderError: (e) => `Error: ${e.message}` }).plain).toBe('{ error: [Error: x] }');
  });

  it('never runs code of the value', () => {
    let calls = 0;
    const trap = {
      get secret() { calls++; return 1; },
      toString() { calls++; return ''; },
      toJSON() { calls++; return {}; },
      [Symbol.toPrimitive]() { calls++; return 1; },
      get [Symbol.toStringTag]() { calls++; return 'x'; },
    };
    inspect(trap);
    expect(calls).toBe(0);
  });

  it('survives hostile proxies', () => {
    const hostile = new Proxy({}, { getPrototypeOf() { throw new Error('no'); }, ownKeys() { throw new Error('no'); } });
    expect(inspect({ hostile }).plain).toContain('can’t be inspected');
  });

  it('stays bounded for huge values', () => {
    const wide = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`key${i}`, i]));
    expect(inspect(wide).plain).toContain('... 4900 more properties');
    const text = inspect(Array.from({ length: 100 }, () => 'x'.repeat(50_000)), { maxStringLength: 50_000, maxChars: 100_000 }).plain;
    expect(text.length).toBeLessThan(400_000);
    expect(inspect('y'.repeat(20_000)).plain).toContain('... 10000 more characters');
  });
});

import { describe, expect, it } from 'vitest';
import { OutputBudget } from '../../../src/sandbox/output';
import type { ProgramMessage } from '../../../src/sandbox/protocol';
import { Outbox } from '../../../src/sandbox/workers/outbox';
import { StdinQueue } from '../../../src/sandbox/workers/stdin';

const out = (text: string): ProgramMessage => ({ type: 'stdout', text });

function outbox(limit = 1e9) {
  const batches: ProgramMessage[][] = [];
  const clock = { now: 0 };
  return { batches, clock, box: new Outbox((batch) => batches.push(batch), limit, () => clock.now) };
}

describe('Outbox', () => {
  it('sends single lines at once', () => {
    const { box, batches } = outbox();
    box.send(out('a\n'));
    box.send(out('b\n'));
    expect(batches).toEqual([[out('a\n')], [out('b\n')]]);
  });

  it('batches a flood and joins its text', () => {
    const { box, batches } = outbox();
    for (let i = 0; i < 100_000; i++) box.send(out('x\n'));
    box.flush();
    expect(batches.length).toBeLessThan(600);
    const text = batches.flat().map((message) => (message.type === 'stdout' ? message.text : '')).join('');
    expect(text).toBe('x\n'.repeat(100_000));
  });

  it('goes back to single lines after a pause', () => {
    const { box, batches, clock } = outbox();
    for (let i = 0; i < 10_000; i++) box.send(out('x'));
    box.flush();
    clock.now += 2000;
    const before = batches.length;
    box.send(out('later'));
    expect(batches.length).toBe(before + 1);
  });

  it('never holds back anything that needs an answer', () => {
    const { box, batches } = outbox();
    for (let i = 0; i < 2000; i++) box.send(out('x'));
    box.send({ type: 'stdin-request' });
    expect(batches.at(-1)!.at(-1)).toEqual({ type: 'stdin-request' });
  });

  it('keeps the order of streams', () => {
    const { box, batches } = outbox();
    for (let i = 0; i < 1000; i++) {
      box.send(out(`o${i}`));
      box.send({ type: 'stderr', text: `e${i}` });
    }
    box.flush();
    const text = batches.flat().map((message) => ('text' in message ? message.text : '')).join('');
    expect(text).toBe(Array.from({ length: 1000 }, (_, i) => `o${i}e${i}`).join(''));
  });

  it('stops by itself at the output limit', () => {
    const { box, batches } = outbox(10);
    for (let i = 0; i < 100; i++) box.send(out('abcd'));
    expect(batches.flat()).toEqual([out('abcd'), out('abcd'), out('ab'), { type: 'output-limit' }]);
  });
});

describe('OutputBudget', () => {
  it('counts messages without text too, so they can’t flood', () => {
    const budget = new OutputBudget(100);
    let admitted = 0;
    while (budget.admit({ type: 'stdin-request' })[0]?.type === 'stdin-request') admitted++;
    expect(admitted).toBe(6);
    expect(budget.admit(out('x'))).toEqual([]);
  });

  it('survives messages that are not what they claim', () => {
    const budget = new OutputBudget(1000);
    for (const junk of [null, 1, {}, { type: 'stdout' }, { type: 'console', text: 5 }]) {
      expect(() => budget.admit(junk as never)).not.toThrow();
    }
  });
});

describe('StdinQueue', () => {
  it('hands out lines and asks only when it has to wait', async () => {
    let asked = 0;
    const stdin = new StdinQueue(() => asked++);
    stdin.push('one\ntw');
    expect(await stdin.readLine()).toBe('one\n');
    expect(asked).toBe(0);
    const second = stdin.readLine();
    expect(asked).toBe(1);
    stdin.push('o\nthree');
    expect(await second).toBe('two\n');
    stdin.end();
    expect(await stdin.readLine()).toBe('three');
    expect(await stdin.readLine()).toBeNull();
    stdin.push('ignored');
    expect(await stdin.readLine()).toBeNull();
  });
});

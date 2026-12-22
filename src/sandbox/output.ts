import type { ProgramMessage } from './protocol';

/** Shared by the program's outbox and the relay, so both count the same way. */

export type TextMessage = { type: 'stdout' | 'stderr'; text: string };

export function isText(message: ProgramMessage): message is TextMessage {
  return (message?.type === 'stdout' || message?.type === 'stderr') && typeof message.text === 'string';
}

/**
 * What a message counts towards the output limit. Nothing is free, or it could
 * flood. Data is cheaper than text, because nobody prints it to a terminal.
 */
export function costOf(message: ProgramMessage): number {
  if (isText(message)) return message.text.length;
  switch (message?.type) {
    case 'console':
      return String(message.text).length + 1;
    case 'image':
      return 5000;
    case 'table':
      return 16 + sizeOf(message) / 8;
    default:
      return 16 + sizeOf(message) / 256;
  }
}

/** Counting stops here. Whatever is larger ends the run anyway. */
const MAX_SIZE = 1 << 30;
const OBJECT_SIZE = 16;

/** Roughly the characters and bytes in a value, however it is nested. */
function sizeOf(value: unknown): number {
  let size = 0;
  const todo = [value];
  while (todo.length > 0 && size < MAX_SIZE) {
    const item = todo.pop();
    if (typeof item === 'string') size += item.length;
    else if (item instanceof ArrayBuffer || ArrayBuffer.isView(item)) size += item.byteLength;
    else if (typeof item === 'object' && item !== null) {
      // Also bounds values that contain themselves.
      size += OBJECT_SIZE;
      for (const part of Object.values(item)) if (typeof part === 'object' || typeof part === 'string') todo.push(part);
    }
  }
  return size;
}

/** Output can wait a moment to be sent together. Everything else needs an answer or ends something. */
export function canWait(message: ProgramMessage): boolean {
  return isText(message) || message?.type === 'console';
}

/** Adds a message to a batch, joining text of the same stream. */
export function append(batch: ProgramMessage[], message: ProgramMessage): void {
  const last = batch.at(-1);
  if (last && isText(last) && isText(message) && last.type === message.type) last.text += message.text;
  else batch.push(isText(message) ? { ...message } : message);
}

/** Cuts a run off at its output limit, keeping what still fits. */
export class OutputBudget {
  #left: number;

  constructor(limit: number) {
    this.#left = limit;
  }

  /** The messages to pass on. Ends with "output-limit" when the budget is gone, then stays empty. */
  admit(message: ProgramMessage): ProgramMessage[] {
    if (this.#left < 0) return [];
    const room = this.#left;
    this.#left -= costOf(message);
    if (this.#left >= 0) return [message];
    const cut: ProgramMessage = { type: 'output-limit' };
    return isText(message) && room > 0 ? [{ ...message, text: message.text.slice(0, room) }, cut] : [cut];
  }
}

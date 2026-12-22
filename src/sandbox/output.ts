import type { ProgramMessage } from './protocol';

/** Shared by the program's outbox and the relay, so both count the same way. */

export type TextMessage = { type: 'stdout' | 'stderr'; text: string };

export function isText(message: ProgramMessage): message is TextMessage {
  return (message?.type === 'stdout' || message?.type === 'stderr') && typeof message.text === 'string';
}

/** What a message counts towards the output limit. Nothing is free, or it could flood. */
export function costOf(message: ProgramMessage): number {
  if (isText(message)) return message.text.length;
  switch (message?.type) {
    case 'console':
      return String(message.text).length + 1;
    case 'image':
      return 5000;
    default:
      return 16;
  }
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

import type { PageMessage } from '../protocol';
import { natives } from './natives';

/** Messages and characters collected at most before they are sent. */
const MAX_MESSAGES = 1_500;
const MAX_CHARS = 3_000_000;
const INTERVAL_MS = 40;

export interface Channel {
  send(message: PageMessage): void;
  /** Sends what has been collected, for when the page is about to go away. */
  flush(): void;
  /** True while console messages would be dropped anyway. Counts the attempt. */
  isFull(): boolean;
}

/** Sends messages in batches, so a page that logs a lot doesn't drown the app. */
export function openChannel(port: MessagePort): Channel {
  const post = port.postMessage.bind(port);
  let queue: PageMessage[] = [];
  let chars = 0;
  let dropped = 0;
  let scheduled = false;
  let lastSent = -INTERVAL_MS;

  const flush = (): void => {
    scheduled = false;
    if (dropped > 0) {
      const text = `${dropped} messages were left out, because the page logs faster than they can be shown.`;
      queue.push({ type: 'console', level: 'warn', text });
    }
    if (queue.length > 0) post(queue);
    queue = [];
    chars = dropped = 0;
    lastSent = natives.now();
  };
  port.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (typeof data === 'number') post(data);
  };

  return {
    send(message) {
      queue.push(message);
      if ('text' in message) chars += message.text.length;
      if (scheduled) return;
      scheduled = true;
      natives.setTimeout(flush, Math.max(0, INTERVAL_MS - (natives.now() - lastSent)));
    },
    flush,
    isFull() {
      if (queue.length < MAX_MESSAGES && chars < MAX_CHARS) return false;
      dropped++;
      return true;
    },
  };
}

import { natives } from './natives';

/** How long a script may keep the page from doing anything else. */
const LIMIT_MS = 5_000;
const FIRST_PACE = 8;
const MAX_PACE = 2_048;

/**
 * Notices loops that never end. The preview adds a counter to every loop
 * (src/preview/script.ts), and the loop calls `tick` when it has gone around
 * `pace` times, then less and less often.
 *
 * What counts is the time since the browser last had a chance to do anything
 * else. A loop that waits for something in between may go on for ever, and so
 * may a generator. Two nested loops can't hide behind each other either.
 */
export function createLoopGuard() {
  const turn = new MessageChannel();
  const postTurn = turn.port2.postMessage.bind(turn.port2);
  let started = 0;
  let last = 0;

  const guard = {
    pace: FIRST_PACE,

    tick(rounds: number, where: string): number {
      const now = natives.now();
      if (started === 0) {
        started = last = now;
        postTurn(null);
      } else if (now - started > LIMIT_MS) {
        throw new Error(`Stopped a loop that kept the page busy for ${LIMIT_MS / 1000} seconds (${where}).`);
      } else if (now - last < 0.05 && guard.pace < MAX_PACE) {
        // Many short loops in a row: asking each of them would only cost time.
        guard.pace *= 2;
      }
      last = now;
      return now - started < 50 ? rounds * 2 : rounds + (rounds >> 3) + 1;
    },

    /** Forgets the time so far, because the page was waiting for the user. */
    pause(): void {
      started = 0;
    },
  };
  // This message only arrives when the script that ran has ended.
  turn.port1.onmessage = () => {
    started = 0;
    guard.pace = FIRST_PACE;
  };
  return guard;
}

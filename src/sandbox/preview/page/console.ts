import { createConsole } from '../../workers/javascript/console';
import type { InspectOptions } from '../../workers/javascript/inspect';
import type { Channel } from './channel';
import type { Places } from './places';

/** Finding out where a message comes from costs more than the message. */
const LOCATED_PER_SECOND = 500;

/** Replaces the page's console with one that also reports to the preview. */
export function installConsole(channel: Channel, places: Places, inspection: Partial<InspectOptions>): void {
  let located = 0;
  let second = 0;
  const shown = createConsole({
    write(level, message) {
      const now = Math.floor(performance.now() / 1000);
      if (now !== second) {
        second = now;
        located = 0;
      }
      const at = located++ < LOCATED_PER_SECOND ? places.innermost(new Error().stack) : undefined;
      channel.send({ type: 'console', level, text: places.replaceIn(message.plain), ...(at && { at }) });
    },
    clear: () => channel.send({ type: 'clear' }),
    trace: () => places.lines(new Error().stack).map((line) => `\n${line}`).join(''),
    options: inspection,
  }) as unknown as Record<string, (...args: unknown[]) => void>;

  const target = console as unknown as Record<string, unknown>;
  for (const [name, method] of Object.entries(shown)) {
    // Values are only formatted while there is room to show them.
    target[name] = /^(?:clear|group|time$|count)/.test(name)
      ? method
      : (...args: unknown[]) => {
          if (!channel.isFull()) method(...args);
        };
  }
}

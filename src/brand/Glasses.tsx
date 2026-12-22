import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import styles from './Glasses.module.css';

interface GlassesProps {
  running: boolean;
  canStop: boolean;
  onRun: () => void;
  onStop: () => void;
  /** What Run would start, for the tooltip. */
  target: string | null;
}

/**
 * The duck's sunglasses are the Run and Stop buttons. The left lens is lit
 * when code can start, the right one when it can be stopped.
 */
export function Glasses({ running, canStop, onRun, onStop, target }: GlassesProps) {
  return (
    <div className={styles.glasses} role="group" aria-label="Run and stop" data-running={running || undefined}>
      <button
        type="button"
        className={styles.run}
        aria-label={target ? `Run ${target}` : 'Run'}
        onClick={onRun}
        {...tip(running ? 'Start again' : target ? `Run ${target}` : 'Run', 'Ctrl+Enter')}
      >
        <Icon name="play" size={19} />
      </button>
      <span className={styles.bridge} aria-hidden="true" />
      <button
        type="button"
        className={styles.stop}
        aria-label="Stop"
        disabled={!canStop}
        onClick={onStop}
        {...tip('Stop', 'Ctrl+Shift+Enter')}
      >
        <Icon name="stop" size={17} />
      </button>
    </div>
  );
}

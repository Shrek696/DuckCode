import { openSettings } from '../app/open';
import { Icon, type IconName } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import styles from './ActivityBar.module.css';
import { toggleSide, useWorkspace, type SideView } from './workspace';

const VIEWS: { id: SideView; label: string; icon: IconName; keys?: string }[] = [
  { id: 'explorer', label: 'Files', icon: 'files', keys: 'Ctrl+Shift+E' },
  { id: 'search', label: 'Search', icon: 'search', keys: 'Ctrl+Shift+F' },
  { id: 'projects', label: 'Projects', icon: 'projects' },
  { id: 'runtimes', label: 'Languages', icon: 'runtime' },
  { id: 'github', label: 'Import from GitHub', icon: 'github' },
];

export function ActivityBar() {
  const side = useWorkspace((state) => state.side);
  return (
    <nav className={styles.bar} aria-label="Side bar views">
      {VIEWS.map(({ id, label, icon, keys }) => (
        <button
          key={id}
          type="button"
          aria-label={label}
          aria-pressed={side.open && side.view === id}
          onClick={() => toggleSide(id)}
          {...tip(label, keys, 'right')}
        >
          <Icon name={icon} size={21} />
        </button>
      ))}
      <button
        type="button"
        className={styles.settings}
        aria-label="Settings"
        onClick={() => void openSettings()}
        {...tip('Settings', 'Ctrl+,', 'right')}
      >
        <Icon name="settings" size={21} />
      </button>
    </nav>
  );
}

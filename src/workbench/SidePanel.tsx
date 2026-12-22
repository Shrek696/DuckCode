import { GitHubImport } from '../app/GitHubImport';
import { Explorer } from './Explorer';
import { LanguagesView } from './LanguagesView';
import { ProjectsView } from './ProjectsView';
import { SearchView } from './SearchView';
import { SideHeader } from './SideHeader';
import styles from './Workbench.module.css';
import { useWorkspace, type SideView } from './workspace';

const VIEWS: Record<SideView, () => React.ReactNode> = {
  explorer: () => <Explorer />,
  search: () => <SearchView />,
  projects: () => <ProjectsView />,
  runtimes: () => <LanguagesView />,
  github: () => (
    <>
      <SideHeader title="Import from GitHub" />
      <div className={styles.github}>
        <GitHubImport />
      </div>
    </>
  ),
};

export function SidePanel() {
  const { view, width } = useWorkspace((state) => state.side);
  return (
    <aside className={styles.side} style={{ width }} aria-label="Side bar">
      {VIEWS[view]()}
    </aside>
  );
}

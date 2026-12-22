import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Duck } from '../brand/Duck';
import { Waterline } from '../brand/Waterline';
import { Button } from '../ui/Button';
import { ToastLayer } from '../ui/toast';
import { TooltipLayer } from '../ui/Tooltip';
import styles from './App.module.css';
import { DialogHost } from './dialogs';
import { goHome, useHash, useProjectStore } from './project';
import { Welcome } from './Welcome';

const Workbench = lazy(() => import('../workbench/Workbench').then((module) => ({ default: module.Workbench })));

export function App() {
  const status = useProjectStore((state) => state.status);
  const meta = useProjectStore((state) => state.meta);
  const hash = useHash();

  useEffect(() => {
    document.title = meta ? `${meta.name} in DuckCode` : 'DuckCode';
  }, [meta]);

  // The address changes a moment before the project is there.
  const leadsToProject = hash.startsWith('#/project/');
  return (
    <>
      <Boundary key={meta?.id ?? 'home'}>
        {status === 'open' ? (
          <Suspense fallback={<Opening />}>
            <Workbench key={meta!.id} />
          </Suspense>
        ) : status === 'opening' || leadsToProject ? (
          <Opening />
        ) : (
          <Welcome />
        )}
      </Boundary>
      <DialogHost />
      <ToastLayer />
      <TooltipLayer />
    </>
  );
}

function Opening() {
  return (
    <div className={styles.opening} role="status" aria-label="Opening the project">
      <Duck size={104} />
      <div>
        <Waterline active />
      </div>
    </div>
  );
}

/** If the interface breaks, the files are still safe. Says so, and offers a way back. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className={styles.broken}>
        <Duck size={104} />
        <h1>DuckCode ran into a problem</h1>
        <p>Your files are stored in this browser and were not touched.</p>
        <pre className="selectable">{error.message}</pre>
        <div>
          <Button variant="primary" icon="refresh" onClick={() => location.reload()}>
            Reload
          </Button>
          <Button
            onClick={() => {
              goHome();
              location.reload();
            }}
          >
            Go to the start page
          </Button>
        </div>
      </main>
    );
  }
}

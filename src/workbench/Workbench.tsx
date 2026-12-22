import { useEffect, useState } from 'react';
import { getEditor, saveAll } from '../app/editor-service';
import { startEngines } from '../app/engine';
import { preparePalette } from '../app/open';
import { useProject } from '../app/project';
import { useIsRunning } from '../app/runs';
import { Waterline } from '../brand/Waterline';
import { useSettings } from '../settings/settings';
import { Resizer } from '../ui/layout';
import { ActivityBar } from './ActivityBar';
import { BottomPanel } from './BottomPanel';
import { EditorArea } from './EditorArea';
import { PreviewPane } from './PreviewPane';
import { SidePanel } from './SidePanel';
import { StatusBar } from './StatusBar';
import { TitleBar } from './TitleBar';
import styles from './Workbench.module.css';
import {
  loadWorkspace,
  resizePanel,
  resizePreview,
  resizeSide,
  saveWorkspace,
  SIZE_LIMITS,
  useWorkspace,
} from './workspace';

export function Workbench() {
  const { fs } = useProject();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    startEngines();
    void preparePalette().catch(() => undefined);
    void loadWorkspace().then(() => {
      setReady(true);
      if (useWorkspace.getState().layout.groups.some((group) => group.tabs.length > 0)) void getEditor();
    });

    // Leaving the tab is the last moment that is certain to come.
    const store = (): void => {
      if (useSettings.getState().autoSave) saveAll();
      void fs.flush();
      void saveWorkspace();
    };
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') store();
    };
    const onLeave = (event: BeforeUnloadEvent): void => {
      store();
      if (useWorkspace.getState().dirty.size > 0 || fs.saveStatus.state !== 'saved') event.preventDefault();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onLeave);
    // Files dropped next to a target must not replace the whole app.
    const ignore = (event: DragEvent): void => event.preventDefault();
    window.addEventListener('dragover', ignore);
    window.addEventListener('drop', ignore);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('dragover', ignore);
      window.removeEventListener('drop', ignore);
    };
  }, [fs]);

  return (
    <div className={styles.workbench}>
      <TitleBar />
      <div className={styles.main}>
        <ActivityBar />
        {ready && <Panes />}
      </div>
      <StatusBar />
    </div>
  );
}

function Panes() {
  const side = useWorkspace((state) => state.side);
  const panel = useWorkspace((state) => state.panel);
  const preview = useWorkspace((state) => state.preview);
  const running = useIsRunning();
  const { innerWidth, innerHeight } = window;
  const onlyPreview = preview.open && preview.maximized;

  return (
    <>
      {side.open && (
        <>
          <SidePanel />
          <Resizer
            axis="x"
            label="Width of the side bar"
            value={side.width}
            min={SIZE_LIMITS.side.min}
            max={Math.min(SIZE_LIMITS.side.max, innerWidth * 0.5)}
            onChange={resizeSide}
            onReset={() => resizeSide(SIZE_LIMITS.side.initial)}
          />
        </>
      )}
      <main className={styles.center} hidden={onlyPreview}>
        <div className={styles.editors} hidden={panel.open && panel.maximized}>
          <EditorArea />
        </div>
        {panel.open && (
          <>
            {/* Calm above, paddling below. */}
            <div className={styles.water}>
              <Resizer
                axis="y"
                inverted
                label="Height of the bottom panel"
                value={panel.height}
                min={SIZE_LIMITS.panel.min}
                max={Math.max(SIZE_LIMITS.panel.min, innerHeight - 220)}
                onChange={resizePanel}
                onReset={() => resizePanel(SIZE_LIMITS.panel.initial)}
              >
                <Waterline active={running} />
              </Resizer>
            </div>
            <div className={styles.panel} style={panel.maximized ? { flex: 1 } : { height: panel.height }}>
              <BottomPanel />
            </div>
          </>
        )}
      </main>
      {preview.open && (
        <>
          {!onlyPreview && (
            <Resizer
              axis="x"
              inverted
              label="Width of the preview"
              value={preview.width}
              min={SIZE_LIMITS.preview.min}
              max={Math.max(SIZE_LIMITS.preview.min, innerWidth - (side.open ? side.width : 0) - 380)}
              onChange={resizePreview}
              onReset={() => resizePreview(SIZE_LIMITS.preview.initial)}
            />
          )}
          <div className={styles.preview} style={onlyPreview ? { flex: 1 } : { width: preview.width }}>
            <PreviewPane />
          </div>
        </>
      )}
    </>
  );
}


import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  clearPreviewMessages,
  dismissPreviewErrors,
  getPreview,
  openPreviewWindow,
  refreshPage,
  showPage,
  stopPage,
  usePreview,
} from '../app/engine';
import { messageOf } from '../app/files';
import { useFiles, useProject } from '../app/project';
import { findPages } from '../app/run-target';
import { plural } from '../app/text';
import { Waterline } from '../brand/Waterline';
import { Button, IconButton } from '../ui/Button';
import { FileIcon } from '../ui/FileIcon';
import { Icon, type IconName } from '../ui/Icon';
import { EmptyState, Resizer } from '../ui/layout';
import { Menu, useMenu } from '../ui/Menu';
import { basename } from '../vfs/paths';
import { ConsoleList } from './ConsoleList';
import styles from './PreviewPane.module.css';
import { openFile, togglePreview, useWorkspace, VIEWPORTS, type Viewport } from './workspace';

const VIEWPORT_ICONS: Record<Viewport, IconName> = {
  fit: 'desktop',
  wide: 'desktop',
  desktop: 'desktop',
  laptop: 'desktop',
  tablet: 'tablet',
  phone: 'phone',
};

export function PreviewPane() {
  const fs = useFiles();
  const { meta } = useProject();
  const { state, page, messages, errors } = usePreview();
  const { viewport, maximized } = useWorkspace((workspace) => workspace.preview);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleHeight, setConsoleHeight] = useState(170);
  const [failure, setFailure] = useState<string | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const pages = findPages(fs);
  const pageMenu = useMenu();
  const viewportMenu = useMenu();

  useEffect(() => {
    let alive = true;
    getPreview().then(
      (session) => alive && session.mount(holder.current!),
      (error: unknown) => alive && setFailure(messageOf(error)),
    );
    return () => {
      alive = false;
    };
  }, []);

  // A project that was left with its preview open comes back that way, but
  // imported code still waits for permission.
  useEffect(() => {
    const { state: now, page: shown } = usePreview.getState();
    if (now === 'idle' && !shown && meta.trusted && findPages(fs).length > 0) void showPage();
  }, []);

  const waiting = state === 'idle' || state === 'stopped';
  // The first page of a session takes a moment. A reload keeps the old page on
  // screen instead of flashing.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (state === 'ready') setShown(true);
    else if (waiting) setShown(false);
  }, [state, waiting]);
  const problems = messages.filter((message) => message.level === 'error').length;

  return (
    <section className={styles.pane} aria-label="Preview">
      <header className={styles.bar}>
        <IconButton
          icon="refresh"
          label="Refresh"
          keys="Alt+R"
          disabled={!page}
          onClick={() => void refreshPage()}
          data-spinning={state === 'loading' || undefined}
        />
        <button
          type="button"
          className={styles.address}
          disabled={pages.length === 0}
          aria-haspopup="menu"
          aria-expanded={pageMenu.isOpen}
          aria-label={page ? `Page: ${page.slice(1)}` : 'Choose a page'}
          onClick={(event) => pageMenu.toggleFrom(event.currentTarget)}
        >
          <Icon name={meta.settings.network ? 'globe' : 'lock'} size={14} />
          <span className="truncate">{page ? page.slice(1) : 'No page'}</span>
          {pages.length > 1 && <Icon name="chevron-down" size={13} />}
        </button>
        <IconButton
          icon={VIEWPORT_ICONS[viewport]}
          label={`Size: ${VIEWPORTS[viewport].label}`}
          aria-haspopup="menu"
          aria-expanded={viewportMenu.isOpen}
          onClick={(event) => viewportMenu.toggleFrom(event.currentTarget)}
        />
        <IconButton icon="external" label="Open in its own window" disabled={!page} onClick={() => page && void openPreviewWindow(page)} />
        <IconButton
          icon={maximized ? 'minimize' : 'maximize'}
          label={maximized ? 'Back to the side' : 'Fill the window'}
          onClick={() => useWorkspace.setState(({ preview }) => ({ preview: { ...preview, maximized: !maximized } }))}
        />
        <IconButton icon="close" label="Close the preview" keys="Ctrl+Shift+B" onClick={() => togglePreview(false)} />
      </header>
      {pageMenu.state && (
        <Menu
          label="Pages"
          anchor={pageMenu.state.anchor}
          opener={pageMenu.state.opener}
          onClose={pageMenu.close}
          items={pages.map((path) => ({
            label: path.slice(1),
            art: <FileIcon path={path} />,
            checked: path === page,
            onSelect: () => void showPage(path),
          }))}
        />
      )}
      {viewportMenu.state && (
        <Menu
          label="Size of the page"
          align="end"
          anchor={viewportMenu.state.anchor}
          opener={viewportMenu.state.opener}
          onClose={viewportMenu.close}
          items={(Object.keys(VIEWPORTS) as Viewport[]).map((id) => ({
            label: VIEWPORTS[id].label,
            checked: id === viewport,
            onSelect: () => useWorkspace.setState(({ preview }) => ({ preview: { ...preview, viewport: id } })),
          }))}
        />
      )}

      <div className={styles.stage} data-framed={viewport !== 'fit' || undefined}>
        <Viewport viewport={viewport}>
          <div ref={holder} className={styles.frame} hidden={waiting} />
        </Viewport>
        {failure ? (
          <EmptyState title="The preview could not start">{failure}</EmptyState>
        ) : waiting ? (
          pages.length === 0 ? (
            <EmptyState duck title="No page to show">
              Add an HTML file, such as index.html, and it appears here.
            </EmptyState>
          ) : (
            <EmptyState
              duck
              title={state === 'stopped' ? 'The page was stopped' : 'This page has not been run yet'}
              actions={
                <Button variant="primary" icon="play" onClick={() => void showPage(page ?? pages[0])}>
                  Show {basename(page ?? pages[0]!)}
                </Button>
              }
            >
              {state === 'stopped'
                ? 'All of its scripts have ended.'
                : meta.trusted
                  ? 'It runs in a sandbox next to your code.'
                  : 'The project was imported, so nothing runs until you say so.'}
            </EmptyState>
          )
        ) : null}
        {state === 'loading' && !shown && (
          <div className={styles.loading} role="status" aria-label="The page is loading">
            <div>
              <Waterline active />
            </div>
          </div>
        )}
        {state === 'unresponsive' && (
          <div className={styles.notice} role="alert">
            <p>
              <strong>The page doesn’t respond</strong>
              One of its scripts may be stuck in a loop.
            </p>
            <Button size="sm" onClick={() => void refreshPage()}>
              Refresh
            </Button>
            <Button size="sm" variant="primary" onClick={() => void stopPage()}>
              Stop it
            </Button>
          </div>
        )}
        {errors.length > 0 && !waiting && <ErrorOverlay onShowConsole={() => setConsoleOpen(true)} />}
      </div>

      {consoleOpen && (
        <Resizer
          axis="y"
          inverted
          label="Height of the console"
          value={consoleHeight}
          min={70}
          max={600}
          onChange={setConsoleHeight}
        />
      )}
      <div className={styles.console} data-open={consoleOpen || undefined} style={consoleOpen ? { height: consoleHeight } : undefined}>
        <header>
          <button type="button" aria-expanded={consoleOpen} onClick={() => setConsoleOpen(!consoleOpen)}>
            <Icon name="chevron-right" size={13} />
            Console
            <span data-errors={problems > 0 || undefined}>
              {problems > 0 ? plural(problems, 'error') : messages.length > 0 ? plural(messages.length, 'message') : ''}
            </span>
          </button>
          {messages.length > 0 && (
            <IconButton icon="clear" size={15} label="Clear the console" onClick={clearPreviewMessages} />
          )}
        </header>
        {consoleOpen &&
          (messages.length === 0 ? (
            <p className={styles.quiet}>What the page logs shows up here.</p>
          ) : (
            <ConsoleList messages={messages} />
          ))}
      </div>
    </section>
  );
}

/** Lays the page out at a fixed size and shrinks it to fit. */
function Viewport({ viewport, children }: { viewport: Viewport; children: React.ReactNode }) {
  const { width, height } = VIEWPORTS[viewport];
  const outer = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const element = outer.current;
    if (!element || width === 0) return;
    const measure = (): void =>
      setScale(Math.min(1, (element.clientWidth - 24) / width, (element.clientHeight - 44) / height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [width, height]);

  const fixed = width > 0;
  return (
    <div ref={outer} className={styles.viewport}>
      <div
        className={styles.screen}
        style={fixed ? { width: width * scale, height: height * scale } : { width: '100%', height: '100%' }}
      >
        <div style={fixed ? { width, height, transform: `scale(${scale})`, transformOrigin: '0 0' } : { width: '100%', height: '100%' }}>
          {children}
        </div>
      </div>
      {fixed && (
        <p>
          {width} by {height}
          {scale < 0.995 && `, shown at ${Math.round(scale * 100)}%`}
        </p>
      )}
    </div>
  );
}

function ErrorOverlay({ onShowConsole }: { onShowConsole: () => void }) {
  const errors = usePreview((state) => state.errors);
  const { message, location } = errors[0]!;
  return (
    <div className={styles.error} role="alert">
      <Icon name="error" size={18} />
      <div>
        <strong className="selectable">{message}</strong>
        <p>
          {location && (
            <button type="button" onClick={() => openFile(location.path, { location })}>
              {location.path.slice(1)}, line {location.line}
            </button>
          )}
          {errors.length > 1 && (
            <button type="button" onClick={onShowConsole}>
              {plural(errors.length - 1, 'more error')}
            </button>
          )}
        </p>
      </div>
      <IconButton icon="close" size={16} label="Hide" onClick={dismissPreviewErrors} />
    </div>
  );
}

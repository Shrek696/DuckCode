import { useCallback, useEffect, useState, type DragEvent } from 'react';
import { Duck, Wordmark } from '../brand/Duck';
import { TEMPLATES } from '../templates';
import { Button, IconButton } from '../ui/Button';
import { badgeForType, LanguageBadge } from '../ui/FileIcon';
import { Icon, type IconName } from '../ui/Icon';
import { Keys } from '../ui/Keys';
import { Menu, useMenu } from '../ui/Menu';
import type { ProjectMeta } from '../vfs/db';
import { listProjects } from '../vfs/projects';
import { openRepository } from './commands';
import { createFromPicked, createFromTemplate, pickFolder, pickZip } from './create';
import { openGitHubImport, openNewProject, openPrivacy, openSettings, openShortcuts } from './open';
import { hasFiles, readDropped } from './pick-files';
import { goToProject } from './project';
import { onProjectsChange, projectActions } from './project-actions';
import { formatAge } from './text';
import styles from './Welcome.module.css';

export function Welcome() {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const [dropping, setDropping] = useState(false);

  const refresh = useCallback(() => {
    void listProjects().then(setProjects, () => setProjects([]));
  }, []);
  useEffect(() => {
    refresh();
    return onProjectsChange(refresh);
  }, [refresh]);

  const onDragOver = (event: DragEvent): void => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropping(true);
  };
  const onDrop = (event: DragEvent): void => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    setDropping(false);
    void readDropped(event.dataTransfer).then(createFromPicked);
  };

  return (
    <div
      className={styles.page}
      onDragOver={onDragOver}
      onDragLeave={(event) => event.currentTarget === event.target && setDropping(false)}
      onDrop={onDrop}
    >
      <section className={styles.above}>
        <header className={styles.bar}>
          <Wordmark size={27} />
          <nav aria-label="About DuckCode">
            <BarButton icon="keyboard" label="Shortcuts" onClick={openShortcuts} />
            <BarButton icon="shield" label="Privacy" onClick={openPrivacy} />
            <BarButton icon="settings" label="Settings" onClick={() => openSettings()} />
            <BarButton icon="github" label="GitHub" onClick={openRepository} />
          </nav>
        </header>

        <div className={styles.hero}>
          <div className={styles.pitch}>
            <h1>Your next great idea starts here.</h1>
            <p>Write code, run it for real and keep it to yourself. Everything stays in this browser.</p>
            <div className={styles.actions}>
              <Button variant="primary" size="lg" icon="plus" onClick={() => openNewProject()}>
                New project
              </Button>
              <Button size="lg" icon="folder-open" onClick={pickFolder}>
                Open a folder
              </Button>
              <Button size="lg" icon="archive" onClick={pickZip}>
                Import ZIP
              </Button>
              <Button size="lg" icon="github" onClick={() => openGitHubImport()}>
                Import from GitHub
              </Button>
            </div>
          </div>
          <div className={styles.pond} aria-hidden="true">
            <Duck size={336} glint className={styles.duck} />
          </div>
        </div>
      </section>

      <main className={styles.below}>
        <Surface />
        <div className={styles.columns}>
          <section aria-labelledby="recent-title">
            <h2 id="recent-title">Recent projects</h2>
            <RecentProjects projects={projects} />
          </section>
          <section aria-labelledby="templates-title">
            <h2 id="templates-title">Start from a template</h2>
            <ul className={styles.templates}>
              {TEMPLATES.map((template) => {
                const badge = template.badge ? badgeForType(template.badge) : null;
                return (
                  <li key={template.id}>
                    <button type="button" onClick={() => createFromTemplate(template.id, template.name)}>
                      {badge ? <LanguageBadge {...badge} size={30} /> : <EmptyBadge />}
                      <span>
                        <strong>{template.name}</strong>
                        <small>{template.description}</small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
        <footer className={styles.footer}>
          <dl>
            <Shortcut keys="Ctrl+Enter" does="Run" />
            <Shortcut keys="Ctrl+P" does="Open a file" />
            <Shortcut keys="Ctrl+Shift+P" does="All commands" />
            <Shortcut keys="Ctrl+Shift+F" does="Search in files" />
            <Shortcut keys="Ctrl+`" does="Terminal" />
          </dl>
          <button type="button" className={styles.link} onClick={openShortcuts}>
            All shortcuts
          </button>
        </footer>
      </main>

      {dropping && (
        <div className={styles.drop}>
          <Icon name="download" size={30} />
          <strong>Drop a folder, files or a ZIP to open them as a project</strong>
        </div>
      )}
    </div>
  );
}

function BarButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" className={styles.barButton} onClick={onClick}>
      <Icon name={icon} size={17} />
      {label}
    </button>
  );
}

/** The waterline the duck floats on, with the rings it made when it came up. */
function Surface() {
  return (
    <div className={styles.surface} aria-hidden="true">
      <i />
      <svg viewBox="0 0 640 40" width="640" height="40">
        <path d="M0 20H54q14 -0.7 28 0q14 2.2 28 0q14 -3.6 28 0q14 4.9 28 0q14 -6.1 28 0q14 7.1 28 0q14 -7.9 28 0q14 8.5 28 0q14 -8.9 28 0q14 9 28 0q14 -8.9 28 0q14 8.5 28 0q14 -7.9 28 0q14 7.1 28 0q14 -6.1 28 0q14 4.9 28 0q14 -3.6 28 0q14 2.2 28 0q14 -0.7 28 0H640" />
      </svg>
      <i />
    </div>
  );
}

function RecentProjects({ projects }: { projects: ProjectMeta[] | null }) {
  const [all, setAll] = useState(false);
  if (projects === null) return null;
  if (projects.length === 0) {
    return (
      <p className={styles.none}>
        Projects you create show up here. They are stored in this browser only, so export the ones you want to keep
        somewhere else too.
      </p>
    );
  }
  const shown = all ? projects : projects.slice(0, 6);
  return (
    <>
      <ul className={styles.recent}>
        {shown.map((project) => (
          <RecentProject key={project.id} project={project} />
        ))}
      </ul>
      {projects.length > shown.length && (
        <button type="button" className={styles.link} onClick={() => setAll(true)}>
          Show all {projects.length} projects
        </button>
      )}
    </>
  );
}

function RecentProject({ project }: { project: ProjectMeta }) {
  const menu = useMenu();
  const badge = project.mainType ? badgeForType(project.mainType) : null;
  return (
    <li
      onContextMenu={(event) => {
        event.preventDefault();
        menu.openAt(event.clientX, event.clientY);
      }}
    >
      <button type="button" className={styles.open} onClick={() => goToProject(project.id)}>
        {badge ? <LanguageBadge {...badge} size={24} /> : <EmptyBadge size={24} />}
        <strong className="truncate">{project.name}</strong>
        <span>{project.fileCount === 1 ? '1 file' : `${project.fileCount} files`}</span>
        <time dateTime={new Date(project.updatedAt).toISOString()}>{formatAge(project.updatedAt)}</time>
      </button>
      <IconButton
        icon="more"
        label={`Actions for ${project.name}`}
        aria-haspopup="menu"
        aria-expanded={menu.isOpen}
        onClick={(event) => menu.toggleFrom(event.currentTarget)}
      />
      {menu.state && (
        <Menu
          label={project.name}
          anchor={menu.state.anchor}
          opener={menu.state.opener}
          align="end"
          onClose={menu.close}
          items={projectActions(project)}
        />
      )}
    </li>
  );
}

function EmptyBadge({ size = 30 }: { size?: number }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" style={{ flex: 'none' }}>
      <path
        d="M2.3 4a.8.8 0 0 1 .8-.8h13.8a.8.8 0 0 1 .8.8v5a7.7 7.7 0 0 1-15.4 0V4Z"
        fill="none"
        stroke="var(--text-3)"
        strokeWidth="1.4"
      />
    </svg>
  );
}

function Shortcut({ keys, does }: { keys: string; does: string }) {
  return (
    <div>
      <dt>{does}</dt>
      <dd>
        <Keys combo={keys} />
      </dd>
    </div>
  );
}

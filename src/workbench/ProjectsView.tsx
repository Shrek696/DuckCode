import { useCallback, useEffect, useState } from 'react';
import { confirm } from '../app/dialogs';
import { exportProject } from '../app/files';
import { openNewProject, openProjectSettings, openRecovery } from '../app/open';
import { goToProject, useProject } from '../app/project';
import { onProjectsChange, projectActions, projectsChanged } from '../app/project-actions';
import { formatAge, formatBytes, plural } from '../app/text';
import { Button, IconButton } from '../ui/Button';
import { badgeForType, LanguageBadge } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { Menu, useMenu } from '../ui/Menu';
import type { ProjectMeta } from '../vfs/db';
import { BIN_DAYS, eraseProject, listDeletedProjects, listProjects, restoreProject } from '../vfs/projects';
import styles from './ProjectsView.module.css';
import { SideHeader } from './SideHeader';

export function ProjectsView() {
  const { meta } = useProject();
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [deleted, setDeleted] = useState<ProjectMeta[]>([]);
  const refresh = useCallback(() => {
    void listProjects().then(setProjects);
    void listDeletedProjects().then(setDeleted);
  }, []);
  useEffect(() => {
    refresh();
    return onProjectsChange(refresh);
  }, [refresh, meta]);

  const erase = async (project: ProjectMeta): Promise<void> => {
    const answer = await confirm({
      title: `Erase ${project.name} for good?`,
      description: 'The project, its backups and its deleted files are erased. This can’t be undone.',
      confirm: 'Erase project',
      danger: true,
    });
    if (answer !== 'confirm') return;
    await eraseProject(project.id);
    projectsChanged();
  };

  const others = projects.filter((project) => project.id !== meta.id);
  return (
    <div className={styles.view}>
      <SideHeader title="Projects">
        <IconButton icon="plus" label="New project" onClick={() => void openNewProject()} />
      </SideHeader>
      <div className={styles.scroll}>
        <section className={styles.current} aria-label="Open project">
          <strong>{meta.name}</strong>
          <p>
            {plural(meta.fileCount, 'file')}, {formatBytes(meta.bytes)}
          </p>
          <div>
            <Button variant="ghost" size="sm" icon="archive" onClick={() => void exportProject()}>
              Export as ZIP
            </Button>
            <Button variant="ghost" size="sm" icon="history" onClick={() => void openRecovery()}>
              Bin and backups
            </Button>
            <Button variant="ghost" size="sm" icon="settings" onClick={() => void openProjectSettings()}>
              Project settings
            </Button>
          </div>
        </section>

        <h3>Other projects</h3>
        {others.length === 0 && <p className={styles.none}>This is your only project.</p>}
        <ul>
          {others.map((project) => (
            <ProjectRow key={project.id} project={project} />
          ))}
        </ul>

        {deleted.length > 0 && (
          <>
            <h3>Deleted projects</h3>
            <p className={styles.none}>They are erased after {BIN_DAYS} days.</p>
            <ul>
              {deleted.map((project) => (
                <li key={project.id} className={styles.deleted}>
                  <span className="truncate">{project.name}</span>
                  <Button size="sm" variant="ghost" onClick={() => void restoreProject(project.id).then(projectsChanged)}>
                    Restore
                  </Button>
                  <IconButton icon="trash" size={16} label={`Erase ${project.name}`} onClick={() => void erase(project)} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function ProjectRow({ project }: { project: ProjectMeta }) {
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
        {badge ? <LanguageBadge {...badge} size={19} /> : <Icon name="folder" />}
        <span className="truncate">{project.name}</span>
        <small>{formatAge(project.updatedAt)}</small>
      </button>
      <IconButton
        icon="more"
        size={16}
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
          onClose={menu.close}
          items={projectActions(project)}
        />
      )}
    </li>
  );
}

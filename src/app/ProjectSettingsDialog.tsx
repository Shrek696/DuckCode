import { useState } from 'react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Select, Switch, TextField } from '../ui/fields';
import { Setting } from '../ui/Setting';
import type { RunTarget } from '../vfs/db';
import { basename } from '../vfs/paths';
import { showDialog } from './dialogs';
import { runnable } from './engine';
import { changeProject, changeProjectSettings, useProject } from './project';
import { projectsChanged } from './project-actions';
import { findPages, findPrograms } from './run-target';
import { formatBytes, formatDateTime, plural } from './text';

export function open(): void {
  void showDialog((close) => <ProjectSettingsDialog close={close} />);
}

const DATABASE = /\.(db|sqlite|sqlite3|db3)$/i;
const NEW_DATABASE = '/data.sqlite';

function ProjectSettingsDialog({ close }: { close: () => void }) {
  const { meta, fs } = useProject();
  const { network, runTarget, database } = meta.settings;
  const [name, setName] = useState(meta.name);

  const programs = findPrograms(fs, runnable);
  const pages = findPages(fs);
  const targets = [
    { value: 'auto', label: 'The open file', hint: 'Decides by itself' },
    ...pages.map((path) => ({ value: `preview:${path}`, label: path.slice(1), hint: 'Page' })),
    ...programs.map((path) => ({ value: `file:${path}`, label: path.slice(1), hint: runnable(path)?.name })),
  ];
  const databases = fs
    .walk()
    .filter((stat) => stat.kind === 'file' && DATABASE.test(stat.path))
    .map((stat) => stat.path);
  const wanted = database ?? 'none';

  const rename = (): void => {
    const next = name.trim();
    if (next && next !== meta.name) void changeProject({ name: next }).then(projectsChanged);
  };

  return (
    <Dialog
      title="Project settings"
      width={620}
      onClose={() => {
        rename();
        close();
      }}
      onSubmit={() => {
        rename();
        close();
      }}
      footer={
        <Button variant="primary" submit>
          Done
        </Button>
      }
    >
      <TextField label="Name" value={name} onChange={setName} maxLength={80} error={name.trim() ? null : 'A project needs a name.'} />

      <Setting
        title="What Run starts"
        description="By default the file you are looking at, or the page it belongs to."
      >
        <Select
          label="What Run starts"
          width={230}
          value={runTarget.type === 'auto' ? 'auto' : `${runTarget.type}:${runTarget.path}`}
          options={targets}
          onChange={(value) => {
            const [type, path] = value.split(/:(.*)/s) as [RunTarget['type'], string];
            void changeProjectSettings({ runTarget: type === 'auto' ? { type } : { type, path } });
          }}
        />
      </Setting>

      <Setting
        title="Network access"
        description="Lets this project’s programs and pages reach the internet. Turn it on only for code you trust, because it can then send data out."
      >
        <Switch label="Network access" checked={network} onChange={(value) => changeProjectSettings({ network: value })} />
      </Setting>

      <Setting
        title="SQL database"
        description="A temporary database is gone when the project closes. One kept in a file is saved after every run."
      >
        <Select
          label="SQL database"
          width={230}
          value={wanted}
          options={[
            { value: 'none', label: 'Temporary' },
            ...[...new Set([...databases, ...(database ? [database] : [])])].map((path) => ({ value: path, label: basename(path) })),
            ...(databases.includes(NEW_DATABASE) || database === NEW_DATABASE
              ? []
              : [{ value: NEW_DATABASE, label: 'New file data.sqlite' }]),
          ]}
          onChange={(value) => changeProjectSettings({ database: value === 'none' ? null : value })}
        />
      </Setting>

      <Setting
        title="Permission to run"
        description={
          meta.trusted
            ? 'Code in this project runs without asking first.'
            : 'This project was imported. DuckCode asks before it runs anything.'
        }
      >
        <Switch label="Permission to run" checked={meta.trusted} onChange={(trusted) => changeProject({ trusted })} />
      </Setting>

      <p style={{ marginTop: 16, color: 'var(--text-3)' }}>
        {plural(meta.fileCount, 'file')}, {formatBytes(meta.bytes)}. Created {formatDateTime(meta.createdAt)}
        {originText(meta.origin)}.
      </p>
    </Dialog>
  );
}

function originText(origin: ReturnType<typeof useProject>['meta']['origin']): string {
  switch (origin.type) {
    case 'github':
      return ` from ${origin.repo} on GitHub, branch ${origin.ref}`;
    case 'zip':
      return ` from ${origin.file}`;
    case 'folder':
      return ` from the folder ${origin.folder}`;
    case 'copy':
      return ` as a copy of ${origin.of}`;
    case 'template':
      return '';
  }
}

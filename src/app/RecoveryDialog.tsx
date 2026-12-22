import { useCallback, useEffect, useState } from 'react';
import { Button, IconButton } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Segmented } from '../ui/fields';
import { FileIcon } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/layout';
import { toast } from '../ui/toast';
import type { Backup, BinEntry } from '../vfs/db';
import { basename, dirname } from '../vfs/paths';
import {
  createBackup,
  deleteBackup,
  emptyBin,
  listBackups,
  listBin,
  onBinChange,
  restoreBackup,
  restoreFromBin,
} from '../vfs/projects';
import { openFile } from '../workbench/workspace';
import { ask, confirm, showDialog } from './dialogs';
import { saveAll } from './editor-service';
import { useProject } from './project';
import styles from './RecoveryDialog.module.css';
import { formatAge, formatBytes, formatDateTime, plural } from './text';

export function open(): void {
  void showDialog((close) => <RecoveryDialog close={close} />);
}

type View = 'bin' | 'backups';

function RecoveryDialog({ close }: { close: () => void }) {
  const [view, setView] = useState<View>('bin');
  return (
    <Dialog title="Deleted files and backups" width={640} height={540} onClose={close} flush>
      <div className={styles.switch}>
        <Segmented
          label="What to show"
          value={view}
          options={[
            { value: 'bin', label: 'Deleted files', icon: 'trash' },
            { value: 'backups', label: 'Backups', icon: 'history' },
          ]}
          onChange={setView}
        />
      </div>
      {view === 'bin' ? <Bin close={close} /> : <Backups />}
    </Dialog>
  );
}

function Bin({ close }: { close: () => void }) {
  const { meta, fs } = useProject();
  const [entries, setEntries] = useState<BinEntry[] | null>(null);
  const refresh = useCallback(() => void listBin(meta.id).then(setEntries), [meta.id]);
  useEffect(() => {
    refresh();
    return onBinChange(refresh);
  }, [refresh]);

  const restore = async (entry: BinEntry): Promise<void> => {
    const path = await restoreFromBin(fs, entry);
    toast({ tone: 'success', title: `Restored ${basename(path)}` });
    if (entry.kind === 'file') {
      openFile(path);
      close();
    }
  };
  const empty = async (): Promise<void> => {
    const answer = await confirm({
      title: 'Empty the bin?',
      description: `${plural(entries!.length, 'item')} will be erased for good. This can’t be undone.`,
      confirm: 'Erase everything',
      danger: true,
    });
    if (answer === 'confirm') await emptyBin(meta.id);
  };

  if (!entries) return null;
  if (entries.length === 0) {
    return (
      <EmptyState title="The bin is empty" duck>
        Files you delete wait here for 30 days.
      </EmptyState>
    );
  }
  return (
    <>
      <ul className={styles.list}>
        {entries.map((entry) => (
          <li key={entry.id}>
            {entry.kind === 'dir' ? <Icon name="folder" /> : <FileIcon path={entry.path} size={19} />}
            <div>
              <strong className="truncate">{basename(entry.path)}</strong>
              <span>
                {dirname(entry.path) === '/' ? 'From the project folder' : `From ${dirname(entry.path).slice(1)}`}, deleted{' '}
                {formatAge(entry.deletedAt)}
                {entry.kind === 'dir' && `, ${plural(entry.snapshot.files.length, 'file')}`}
              </span>
            </div>
            <Button size="sm" onClick={() => restore(entry)}>
              Restore
            </Button>
          </li>
        ))}
      </ul>
      <footer className={styles.footer}>
        <span>Items are erased after 30 days.</span>
        <Button variant="danger" size="sm" onClick={empty}>
          Empty the bin
        </Button>
      </footer>
    </>
  );
}

function Backups() {
  const { meta, fs } = useProject();
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const refresh = useCallback(() => void listBackups(meta.id).then(setBackups), [meta.id]);
  useEffect(refresh, [refresh]);

  const create = async (): Promise<void> => {
    const label = await ask({
      title: 'Back up the project',
      description: 'Keeps a copy of every file as it is now.',
      label: 'Name',
      initial: `Backup, ${formatDateTime(Date.now())}`,
      action: 'Back up',
    });
    if (!label) return;
    saveAll();
    await createBackup(fs, label);
    refresh();
  };
  const restore = async (backup: Backup): Promise<void> => {
    const answer = await confirm({
      title: `Go back to “${backup.label}”?`,
      description: 'All files change to how they were then. The current state is backed up first, so you can return to it.',
      confirm: 'Restore backup',
    });
    if (answer !== 'confirm') return;
    saveAll();
    await restoreBackup(fs, backup);
    toast({ tone: 'success', title: `Restored “${backup.label}”` });
    refresh();
  };
  const remove = async (backup: Backup): Promise<void> => {
    const answer = await confirm({
      title: `Erase “${backup.label}”?`,
      description: 'This backup can’t be brought back.',
      confirm: 'Erase backup',
      danger: true,
    });
    if (answer !== 'confirm') return;
    await deleteBackup(backup.id);
    refresh();
  };

  if (!backups) return null;
  return (
    <>
      {backups.length === 0 ? (
        <EmptyState title="No backups yet" duck>
          DuckCode makes one by itself before it replaces files. You can make your own at any time.
        </EmptyState>
      ) : (
        <ul className={styles.list}>
          {backups.map((backup) => (
            <li key={backup.id}>
              <Icon name="history" />
              <div>
                <strong className="truncate">{backup.label}</strong>
                <span>
                  {formatDateTime(backup.createdAt)}, {plural(backup.fileCount, 'file')}, {formatBytes(backup.bytes)}
                  {backup.automatic && ', made automatically'}
                </span>
              </div>
              <Button size="sm" onClick={() => restore(backup)}>
                Restore
              </Button>
              <IconButton icon="trash" label={`Erase ${backup.label}`} onClick={() => remove(backup)} />
            </li>
          ))}
        </ul>
      )}
      <footer className={styles.footer}>
        <span>Backups are stored in this browser. Export a ZIP to keep one elsewhere.</span>
        <Button variant="primary" size="sm" icon="plus" onClick={create}>
          Back up now
        </Button>
      </footer>
    </>
  );
}

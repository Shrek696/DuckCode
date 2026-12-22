import { useEffect, useMemo, useState } from 'react';
import { runtimes } from '../app/engine';
import { download, messageOf } from '../app/files';
import { changeProjectSettings, useFiles, useProject } from '../app/project';
import { formatBytes } from '../app/text';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/layout';
import { toast } from '../ui/toast';
import { basename, extname } from '../vfs/paths';
import styles from './FileView.module.css';
import { showPanel } from './workspace';

const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};
const DATABASES = new Set(['.db', '.sqlite', '.sqlite3', '.db3']);

/** Files that aren't text: images are shown, databases can be opened, the rest can be saved. */
export function FileView({ path }: { path: string }) {
  const fs = useFiles();
  const { meta } = useProject();
  const size = fs.stat(path)?.size ?? 0;
  const mime = IMAGES[extname(path)];
  if (mime) return <ImageView path={path} mime={mime} size={size} />;

  const isDatabase = DATABASES.has(extname(path));
  const inUse = meta.settings.database === path;
  const useDatabase = async (): Promise<void> => {
    const before = meta.settings.database;
    await changeProjectSettings({ database: path });
    try {
      // Reading its tables is the proof that it really is a database.
      await runtimes().sql.schema();
      showPanel('results');
    } catch (error) {
      await changeProjectSettings({ database: before });
      toast({ tone: 'error', title: `${basename(path)} could not be opened`, detail: messageOf(error) });
    }
  };
  return (
    <EmptyState
      duck
      title={isDatabase ? `${basename(path)} is a SQLite database` : `${basename(path)} is not a text file`}
      actions={
        <>
          {isDatabase && !inUse && (
            <Button variant="primary" icon="database" onClick={() => void useDatabase()}>
              Use it for SQL
            </Button>
          )}
          <Button icon="download" onClick={() => void download([path])}>
            Download, {formatBytes(size)}
          </Button>
        </>
      }
    >
      {isDatabase
        ? inUse
          ? 'SQL files in this project work on this database. Changes are saved back into it.'
          : 'Open it to query its tables from the SQL files of this project.'
        : 'It can’t be shown here, but programs in this project can read it.'}
    </EmptyState>
  );
}

function ImageView({ path, mime, size }: { path: string; mime: string; size: number }) {
  const fs = useFiles();
  const url = useMemo(
    () => URL.createObjectURL(new Blob([fs.readBytes(path) as BlobPart], { type: mime })),
    [fs, fs.version, path, mime],
  );
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [pixels, setPixels] = useState<string | null>(null);
  return (
    <figure className={styles.image}>
      <div>
        <img
          src={url}
          alt={basename(path)}
          onLoad={({ currentTarget: image }) => setPixels(`${image.naturalWidth} by ${image.naturalHeight} pixels`)}
          onError={() => setPixels('This image is damaged')}
        />
      </div>
      <figcaption>
        {pixels}, {formatBytes(size)}
      </figcaption>
    </figure>
  );
}

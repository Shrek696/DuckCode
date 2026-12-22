import { useEffect, useReducer, useRef, useState } from 'react';
import { runtimes } from '../app/engine';
import { messageOf } from '../app/files';
import { formatBytes } from '../app/text';
import { LANGUAGES } from '../editor/languages';
import type { RuntimeDescriptor } from '../runtime/types';
import { Button, IconButton } from '../ui/Button';
import { badgeForType, LanguageBadge } from '../ui/FileIcon';
import { Icon } from '../ui/Icon';
import { Progress } from '../ui/layout';
import { toast } from '../ui/toast';
import styles from './LanguagesView.module.css';
import { SideHeader } from './SideHeader';

const PAGES = new Set(['html', 'css', 'scss', 'less', 'typescriptreact']);
/** Formats nobody expects to run. */
const DATA = new Set(['json', 'markdown', 'xml', 'yaml', 'toml', 'ini', 'graphql', 'diff']);

/** What runs here, what is for editing only, and what each language has downloaded. */
export function LanguagesView() {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  useEffect(() => runtimes().onStatus(refresh), []);

  const descriptors = runtimes().descriptors();
  const runnable = descriptors.filter((descriptor) => descriptor.availability.ok);
  const blocked = descriptors.filter((descriptor) => !descriptor.availability.ok);
  const executed = new Set(descriptors.flatMap((descriptor) => descriptor.languageIds));
  const others = LANGUAGES.filter(({ id }) => !executed.has(id) && !PAGES.has(id) && id !== 'plaintext' && id !== 'jsonc');
  const names = (list: typeof others): string => list.map((language) => language.name).join(', ');

  return (
    <div className={styles.view}>
      <SideHeader title="Languages" />
      <div className={styles.scroll}>
        <h3>Run in this browser</h3>
        <ul>
          <li className={styles.page}>
            <LanguageBadge {...badgeForType('.html')!} size={24} />
            <div>
              <strong>HTML, CSS and JavaScript</strong>
              <p>Pages show up in the live preview. Nothing to download.</p>
            </div>
          </li>
          {runnable.map((descriptor) => (
            <Runtime key={descriptor.id} descriptor={descriptor} />
          ))}
        </ul>
        {blocked.length > 0 && (
          <>
            <h3>Not possible in this browser</h3>
            <ul>
              {blocked.map((descriptor) => (
                <li key={descriptor.id} className={styles.page}>
                  <LanguageBadge {...badgeForType(descriptor.extensions[0]!)!} size={24} />
                  <div>
                    <strong>{descriptor.name}</strong>
                    <p>{!descriptor.availability.ok && descriptor.availability.reason}</p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <h3>For editing only</h3>
        <p className={styles.note}>
          DuckCode highlights these languages but can’t run them. There is no engine that is small, safe and faithful enough
          to do it in a browser.
        </p>
        <p className={styles.editing}>{names(others.filter(({ id }) => !DATA.has(id)))}</p>
        <h3>Data and text</h3>
        <p className={styles.editing}>{names(others.filter(({ id }) => DATA.has(id)))}</p>
      </div>
    </div>
  );
}

function Runtime({ descriptor }: { descriptor: RuntimeDescriptor }) {
  const status = runtimes().status(descriptor.id);
  const [open, setOpen] = useState(false);
  const work = useRef<AbortController | null>(null);
  const downloading = status.state === 'downloading' && status.progress;

  const download = (): void => {
    work.current = new AbortController();
    runtimes()
      .download(descriptor.id, work.current.signal)
      .catch((error: unknown) => {
        if (work.current?.signal.aborted) return;
        toast({ tone: 'error', title: `${descriptor.name} could not be downloaded`, detail: messageOf(error) });
      });
  };

  const state = downloading
    ? `Downloading, ${formatBytes(downloading.loaded)} of ${formatBytes(downloading.total ?? descriptor.downloadBytes)}`
    : status.state === 'failed'
      ? (status.error ?? 'Could not start')
      : status.state === 'ready'
        ? 'Ready'
        : status.cached
          ? 'Downloaded'
          : `Downloads ${formatBytes(descriptor.downloadBytes)} the first time`;

  return (
    <li className={styles.runtime}>
      <div className={styles.head}>
        <LanguageBadge {...badgeForType(descriptor.extensions[0]!)!} size={24} />
        <div>
          <strong>{descriptor.name}</strong>
          <p>{descriptor.engine}</p>
        </div>
        {downloading ? (
          <IconButton icon="close" size={16} label="Cancel the download" onClick={() => work.current?.abort()} />
        ) : status.cached ? (
          <IconButton
            icon="trash"
            size={16}
            label={`Remove the download, ${formatBytes(descriptor.downloadBytes)}`}
            onClick={() => void runtimes().evict(descriptor.id)}
          />
        ) : (
          <IconButton icon="download" size={16} label="Download now" onClick={download} />
        )}
      </div>
      {downloading && (
        <Progress
          label={`Downloading ${descriptor.name}`}
          value={downloading.total ? downloading.loaded / downloading.total : null}
        />
      )}
      <p className={styles.state} data-failed={status.state === 'failed' || undefined}>
        {(status.state === 'ready' || status.cached) && !downloading && status.state !== 'failed' && <Icon name="check" size={14} />}
        {state}
      </p>
      <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide the details' : 'What it can and can’t do'}
      </Button>
      {open && (
        <div className={styles.details}>
          <dl>
            <dt>In the terminal</dt>
            <dd>
              <code>
                {descriptor.command} main{descriptor.extensions[0]}
              </code>
            </dd>
            <dt>Typed input</dt>
            <dd>{{ live: 'While the program runs', upfront: 'Given at the start', none: 'No' }[descriptor.stdin]}</dd>
            <dt>Packages</dt>
            <dd>{descriptor.packages ? 'Yes' : 'No'}</dd>
            <dt>Debugger</dt>
            <dd>{descriptor.debugger ? 'Breakpoints, stepping and variables' : 'No'}</dd>
          </dl>
          <ul>
            {descriptor.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

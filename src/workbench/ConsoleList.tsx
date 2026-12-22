import { useLayoutEffect, useRef } from 'react';
import { currentProject } from '../app/project';
import type { ConsoleLevel } from '../runtime/types';
import type { SourceLocation } from '../shared/types';
import { Icon } from '../ui/Icon';
import { basename } from '../vfs/paths';
import styles from './ConsoleList.module.css';
import { openFile } from './workspace';

interface ConsoleMessage {
  id?: number;
  level: ConsoleLevel;
  text: string;
  location?: SourceLocation;
  count: number;
}

/** Messages of a page. Follows the newest one unless the reader scrolled up. */
export function ConsoleList({ messages }: { messages: readonly ConsoleMessage[] }) {
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    const element = list.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [messages]);
  return (
    <div
      ref={list}
      className={styles.list}
      role="log"
      aria-label="Console messages"
      onScroll={({ currentTarget: element }) => {
        following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 30;
      }}
    >
      {messages.map((message, index) => (
        <ConsoleLine key={message.id ?? index} message={message} />
      ))}
    </div>
  );
}

export function ConsoleLine({ message: { level, text, location, count } }: { message: ConsoleMessage }) {
  return (
    <div className={styles.line} data-level={level}>
      {level === 'error' ? <Icon name="error" size={14} /> : level === 'warn' ? <Icon name="warning" size={14} /> : <span />}
      <pre data-drawing={/[│┌├└─]/.test(text) || undefined}>{text}</pre>
      {count > 1 && <span className={styles.count}>{count > 999 ? '999+' : count}</span>}
      {location && currentProject().fs.exists(location.path) && <LocationLink location={location} />}
    </div>
  );
}

export function LocationLink({ location, full }: { location: SourceLocation; full?: boolean }) {
  return (
    <button type="button" className={styles.location} onClick={() => openFile(location.path, { location })}>
      {full ? location.path.slice(1) : basename(location.path)}:{location.line}
    </button>
  );
}

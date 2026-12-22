import { useMemo, useState } from 'react';
import { fuzzyFilter } from '../search/fuzzy';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/fields';
import { Keys } from '../ui/Keys';
import { COMMANDS, type Command, type CommandGroup } from './commands';
import { showDialog } from './dialogs';
import styles from './ShortcutsDialog.module.css';

export function open(): void {
  void showDialog((close) => <ShortcutsDialog close={close} />);
}

/** Keys that belong to a place rather than to a command. */
const PLACES: { title: string; keys: string }[] = [
  { title: 'Explorer: rename', keys: 'F2' },
  { title: 'Explorer: delete', keys: 'Delete' },
  { title: 'Explorer: open and keep the tab', keys: 'Enter' },
  { title: 'Terminal: stop the program', keys: 'Ctrl+C' },
  { title: 'Terminal: earlier commands', keys: 'Up' },
  { title: 'Terminal: complete a name', keys: 'Tab' },
];

function ShortcutsDialog({ close }: { close: () => void }) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const listed = COMMANDS.filter((command) => command.keys?.length);
    const found = fuzzyFilter(query, listed, (command) => `${command.title} ${command.keys!.join(' ')}`).map(({ item }) => item);
    const byGroup = new Map<CommandGroup, Command[]>();
    for (const command of found) byGroup.set(command.group, [...(byGroup.get(command.group) ?? []), command]);
    return [...byGroup];
  }, [query]);
  const places = fuzzyFilter(query, PLACES, (place) => `${place.title} ${place.keys}`).map(({ item }) => item);

  return (
    <Dialog title="Keyboard shortcuts" width={820} height={620} onClose={close} flush>
      <div className={styles.search}>
        <TextField
          label="Search shortcuts"
          hideLabel
          icon="search"
          placeholder="Search by action or key"
          value={query}
          onChange={setQuery}
          data-autofocus
        />
      </div>
      <div className={styles.groups}>
        {groups.map(([group, commands]) => (
          <section key={group}>
            <h3>{group}</h3>
            <dl>
              {commands.map((command) => (
                <div key={command.id}>
                  <dt>{command.title}</dt>
                  <dd>
                    {command.keys!.map((keys) => (
                      <Keys key={keys} combo={keys} />
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        {places.length > 0 && (
          <section>
            <h3>In one place</h3>
            <dl>
              {places.map((place) => (
                <div key={place.title}>
                  <dt>{place.title}</dt>
                  <dd>
                    <Keys combo={place.keys} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {groups.length === 0 && places.length === 0 && <p className={styles.none}>No shortcut matches “{query}”.</p>}
      </div>
    </Dialog>
  );
}

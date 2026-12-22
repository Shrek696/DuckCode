import { useState } from 'react';
import { TEMPLATES } from '../templates';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/fields';
import { badgeForType, LanguageBadge } from '../ui/FileIcon';
import { createFromTemplate } from './create';
import { showDialog } from './dialogs';
import styles from './dialogs.module.css';

export function open(template?: string): void {
  void showDialog((close) => <NewProjectDialog initial={template ?? 'web'} close={close} />);
}

function NewProjectDialog({ initial, close }: { initial: string; close: () => void }) {
  const [template, setTemplate] = useState(initial);
  const [name, setName] = useState('');
  const chosen = TEMPLATES.find((entry) => entry.id === template)!;

  return (
    <Dialog
      title="New project"
      width={580}
      onClose={close}
      onSubmit={() => {
        close();
        void createFromTemplate(template, name);
      }}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" submit>
            Create project
          </Button>
        </>
      }
    >
      <div className={styles.stack}>
        <TextField label="Name" value={name} onChange={setName} placeholder={chosen.project} maxLength={80} data-autofocus />
        <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend className={styles.legend}>What it starts with</legend>
          <div className={styles.templateGrid}>
            {TEMPLATES.map((entry) => {
              const badge = entry.badge ? badgeForType(entry.badge) : { text: '', color: 'var(--text-off)' };
              return (
                <label key={entry.id}>
                  <input type="radio" name="template" checked={entry.id === template} onChange={() => setTemplate(entry.id)} />
                  {badge && <LanguageBadge {...badge} size={28} />}
                  <span>
                    <strong>{entry.name}</strong>
                    <small>{entry.description}</small>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

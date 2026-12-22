import { Fragment, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { TextField } from '../ui/fields';

/** Dialogs are opened from anywhere with a function call and answer with a promise. */

interface OpenDialog {
  id: number;
  node: ReactNode;
}

const useDialogs = create<{ open: OpenDialog[] }>(() => ({ open: [] }));
let nextId = 1;

export function showDialog<Answer = void>(
  render: (close: (answer?: Answer) => void) => ReactNode,
): Promise<Answer | undefined> {
  return new Promise((resolve) => {
    const id = nextId++;
    const close = (answer?: Answer): void => {
      useDialogs.setState(({ open }) => ({ open: open.filter((entry) => entry.id !== id) }));
      resolve(answer);
    };
    useDialogs.setState(({ open }) => ({ open: [...open, { id, node: render(close) }] }));
  });
}

export function isDialogOpen(): boolean {
  return useDialogs.getState().open.length > 0;
}

export function DialogHost() {
  const open = useDialogs((state) => state.open);
  return open.map(({ id, node }) => <Fragment key={id}>{node}</Fragment>);
}

export interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  /** More room for lists and details. */
  children?: ReactNode;
  /** Says what happens: "Delete file", never "OK". */
  confirm: string;
  cancel?: string;
  /** A second way forward, for example "Don't save". */
  alternative?: string;
  danger?: boolean;
  width?: number;
}

export function confirm(options: ConfirmOptions): Promise<'confirm' | 'alternative' | undefined> {
  return showDialog<'confirm' | 'alternative'>((close) => (
    <Dialog
      role="alertdialog"
      title={options.title}
      description={options.description}
      width={options.width}
      onClose={() => close()}
      onSubmit={() => close('confirm')}
      footer={
        <>
          {options.alternative && (
            <Button variant="ghost" onClick={() => close('alternative')} style={{ marginRight: 'auto' }}>
              {options.alternative}
            </Button>
          )}
          <Button onClick={() => close()}>{options.cancel ?? 'Cancel'}</Button>
          <Button variant={options.danger ? 'danger' : 'primary'} submit data-autofocus>
            {options.confirm}
          </Button>
        </>
      }
    >
      {options.children}
    </Dialog>
  ));
}

export interface AskOptions {
  title: string;
  description?: ReactNode;
  label: string;
  initial?: string;
  placeholder?: string;
  action: string;
  /** Returns what is wrong with the text, or null. */
  validate?: (value: string) => string | null;
}

export function ask(options: AskOptions): Promise<string | undefined> {
  return showDialog<string>((close) => <AskDialog {...options} close={close} />);
}

function AskDialog({
  title,
  description,
  label,
  initial = '',
  placeholder,
  action,
  validate,
  close,
}: AskOptions & { close: (answer?: string) => void }) {
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(false);
  const problem = validate?.(value) ?? (value.trim() ? null : 'Type a name first.');
  return (
    <Dialog
      title={title}
      description={description}
      onClose={() => close()}
      onSubmit={() => (problem ? setTouched(true) : close(value.trim()))}
      footer={
        <>
          <Button onClick={() => close()}>Cancel</Button>
          <Button variant="primary" submit>
            {action}
          </Button>
        </>
      }
    >
      <TextField
        label={label}
        value={value}
        placeholder={placeholder}
        onChange={(next) => {
          setValue(next);
          setTouched(next !== '');
        }}
        error={touched ? problem : null}
        data-autofocus
        onFocus={(event) => event.target.select()}
      />
    </Dialog>
  );
}

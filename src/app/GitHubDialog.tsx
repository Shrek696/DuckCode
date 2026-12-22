import { Dialog } from '../ui/Dialog';
import { showDialog } from './dialogs';
import { GitHubImport } from './GitHubImport';

export function open(address?: string): void {
  void showDialog((close) => (
    <Dialog title="Import from GitHub" width={500} onClose={close}>
      <GitHubImport initial={address} onDone={close} />
    </Dialog>
  ));
}

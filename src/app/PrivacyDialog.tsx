import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { showDialog } from './dialogs';
import { openSettings } from './open';
import styles from './PrivacyDialog.module.css';

export function open(): void {
  void showDialog((close) => (
    <Dialog
      title="Privacy and your data"
      width={680}
      onClose={close}
      footer={
        <>
          <Button
            icon="database"
            onClick={() => {
              close();
              void openSettings('data');
            }}
            style={{ marginRight: 'auto' }}
          >
            Export or delete your data
          </Button>
          <Button variant="primary" onClick={() => close()}>
            Close
          </Button>
        </>
      }
    >
      <div className={styles.text}>
        <p className={styles.lead}>
          DuckCode has no server that could receive your code. There is no account, no advertising, no analytics, no
          tracking and no cookies.
        </p>

        <h3>What is stored, and where</h3>
        <p>
          Projects, deleted files and backups are in this browser’s storage on this computer. So are your settings. Other
          people who use the same browser profile can open them. Clearing the browser’s site data erases them, which is why
          exporting important projects is a good habit.
        </p>

        <h3>When DuckCode uses the network</h3>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Who is contacted</th>
              <th>What they see</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>You open DuckCode, or use a language for the first time</td>
              <td>The host this page comes from</td>
              <td>An ordinary page visit</td>
            </tr>
            <tr>
              <td>You import a repository</td>
              <td>api.github.com and raw.githubusercontent.com</td>
              <td>The repository’s name</td>
            </tr>
            <tr>
              <td>A Python program imports a package such as numpy</td>
              <td>cdn.jsdelivr.net</td>
              <td>The package’s name</td>
            </tr>
            <tr>
              <td>You turn on network access for a project</td>
              <td>Whatever the project’s own code contacts</td>
              <td>Whatever the code sends</td>
            </tr>
          </tbody>
        </table>
        <p>Like every website, these hosts also see your IP address. Your files are never part of a request DuckCode makes.</p>

        <h3>What running code can do</h3>
        <p>
          Programs and pages run in a sandbox without access to your other projects, your settings or the network. You can
          allow the network per project. SECURITY.md in the DuckCode repository describes the sandbox and its limits.
        </p>
      </div>
    </Dialog>
  ));
}

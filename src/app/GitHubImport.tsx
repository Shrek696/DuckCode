import { useEffect, useRef, useState } from 'react';
import type { ImportPlan, ImportProgress, RepoInfo, RepoRef } from '../github/types';
import { GitHubError } from '../github/types';
import { Button } from '../ui/Button';
import { Select, TextField } from '../ui/fields';
import { Icon } from '../ui/Icon';
import { Progress } from '../ui/layout';
import { createFromGitHub } from './create';
import { messageOf } from './files';
import styles from './GitHubImport.module.css';
import { loadGitHub } from './modules';
import { formatBytes, plural } from './text';

/** Finds a public repository, shows what is in it and brings it in as a new project. */

type Step =
  | { name: 'address' }
  | { name: 'looking' }
  | { name: 'found'; ref: RepoRef; info: RepoInfo; branches: string[]; plan: ImportPlan | null }
  | { name: 'loading'; plan: ImportPlan; progress: ImportProgress };

export function GitHubImport({ initial = '', onDone }: { initial?: string; onDone?: () => void }) {
  const [address, setAddress] = useState(initial);
  const [step, setStep] = useState<Step>({ name: 'address' });
  const [problem, setProblem] = useState<string | null>(null);
  const [branch, setBranch] = useState('');
  const work = useRef<AbortController | null>(null);

  useEffect(() => () => work.current?.abort(), []);

  /** Runs one step and turns whatever goes wrong into a sentence. */
  const attempt = async (task: (signal: AbortSignal) => Promise<void>, back: Step): Promise<void> => {
    work.current?.abort();
    const controller = new AbortController();
    work.current = controller;
    setProblem(null);
    try {
      await task(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      setStep(back);
      setProblem(explain(error));
    }
  };

  const look = (): Promise<void> =>
    attempt(async (signal) => {
      const github = await loadGitHub();
      const ref = github.parseRepoUrl(address);
      if (!ref) {
        setProblem('Paste the address of a public repository, such as github.com/owner/name.');
        return;
      }
      setStep({ name: 'looking' });
      const info = await github.getRepo(ref, signal);
      const branches = await github.listBranches(ref, signal);
      const start = ref.ref ?? info.defaultBranch;
      setBranch(start);
      setStep({ name: 'found', ref, info, branches: branches.includes(start) ? branches : [start, ...branches], plan: null });
      const plan = await github.planImport(ref, start, signal);
      setStep((current) => (current.name === 'found' ? { ...current, plan } : current));
    }, { name: 'address' });

  const changeBranch = (next: string): void => {
    if (step.name !== 'found') return;
    setBranch(next);
    const base = { ...step, plan: null };
    setStep(base);
    void attempt(async (signal) => {
      const { planImport } = await loadGitHub();
      const plan = await planImport(step.ref, next, signal);
      setStep((current) => (current.name === 'found' ? { ...current, plan } : current));
    }, base);
  };

  const download = (plan: ImportPlan, back: Step): Promise<void> =>
    attempt(async (signal) => {
      const { downloadImport } = await loadGitHub();
      setStep({ name: 'loading', plan, progress: { filesDone: 0, filesTotal: plan.files.length, bytesDone: 0, bytesTotal: plan.totalBytes } });
      const snapshot = await downloadImport(
        plan,
        (progress) => setStep((current) => (current.name === 'loading' ? { ...current, progress } : current)),
        signal,
      );
      await createFromGitHub(plan, snapshot);
      setStep({ name: 'address' });
      setAddress('');
      onDone?.();
    }, back);

  if (step.name === 'loading') {
    const { progress, plan } = step;
    return (
      <div className={styles.loading}>
        <strong>
          Downloading {plan.info.owner}/{plan.info.repo}
        </strong>
        <Progress label="Files downloaded" value={progress.filesTotal ? progress.filesDone / progress.filesTotal : null} />
        <p>
          {progress.filesDone} of {plural(progress.filesTotal, 'file')}, {formatBytes(progress.bytesDone)}
        </p>
        <Button
          onClick={() => {
            work.current?.abort();
            setStep({ name: 'address' });
          }}
        >
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.form}>
      <TextField
        label="Repository address"
        icon="github"
        value={address}
        placeholder="github.com/owner/name"
        onChange={(value) => {
          setAddress(value);
          setProblem(null);
          if (step.name !== 'address') setStep({ name: 'address' });
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          void look();
        }}
        error={problem}
        hint="Links to a branch or a folder work too."
        data-autofocus
      />
      {step.name !== 'found' && (
        <Button variant="primary" busy={step.name === 'looking'} disabled={address.trim() === ''} onClick={look}>
          {step.name === 'looking' ? 'Looking it up' : 'Find repository'}
        </Button>
      )}
      {step.name === 'found' && (
        <>
          <div className={styles.repo}>
            <strong>
              {step.info.owner}/{step.info.repo}
            </strong>
            {step.info.description && <p>{step.info.description}</p>}
            <dl>
              <dt>Stars</dt>
              <dd>{step.info.stars.toLocaleString('en')}</dd>
              <dt>License</dt>
              <dd>{step.info.license ?? 'None given'}</dd>
              {step.ref.folder && (
                <>
                  <dt>Folder</dt>
                  <dd className="truncate">{step.ref.folder}</dd>
                </>
              )}
              <dt>To download</dt>
              <dd>{step.plan ? `${plural(step.plan.files.length, 'file')}, ${formatBytes(step.plan.totalBytes)}` : 'Counting files'}</dd>
            </dl>
            {step.info.archived && <p>This repository is archived. Its owner doesn’t change it any more.</p>}
            {step.plan && step.plan.skipped.length > 0 && (
              <details>
                <summary>{plural(step.plan.skipped.length, 'file')} will be left out</summary>
                <ul>
                  {step.plan.skipped.slice(0, 50).map((entry) => (
                    <li key={entry.path}>
                      {entry.path}. {entry.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div>
            <span className={styles.label}>Branch</span>
            <Select
              label="Branch"
              value={branch}
              options={step.branches.map((name) => ({ value: name, label: name }))}
              onChange={changeBranch}
            />
          </div>
          <Button
            variant="primary"
            icon="download"
            busy={!step.plan && !problem}
            disabled={!step.plan || step.plan.files.length === 0}
            onClick={() => step.plan && download(step.plan, step)}
          >
            Import as a project
          </Button>
        </>
      )}
      <p className={styles.note}>
        <Icon name="shield" size={16} />
        DuckCode contacts github.com without an account or a token. Nothing you import runs until you say so, and changes
        stay here: they are not sent back to GitHub.
      </p>
    </div>
  );
}

function explain(error: unknown): string {
  if (error instanceof GitHubError && error.code === 'rate-limited' && error.retryAt) {
    const time = error.retryAt.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return `${error.message} Try again at ${time}.`;
  }
  return messageOf(error);
}

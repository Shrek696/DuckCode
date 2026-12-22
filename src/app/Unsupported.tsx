import { Duck } from '../brand/Duck';
import styles from './Unsupported.module.css';

/** What DuckCode can't work without, in words people can act on. */
export function missingFeatures(): string[] {
  const checks: [string, () => boolean][] = [
    ['IndexedDB, to store your projects', () => typeof indexedDB === 'object' && indexedDB !== null],
    ['web workers, to run programs', () => typeof Worker === 'function'],
    ['WebAssembly, for the language engines', () => typeof WebAssembly === 'object'],
    ['modern dialogs and popovers', () => 'showModal' in HTMLDialogElement.prototype && 'showPopover' in HTMLElement.prototype],
    ['the newest JavaScript array functions', () => 'toSorted' in Array.prototype],
  ];
  return checks.filter(([, works]) => !safely(works)).map(([name]) => name);
}

function safely(check: () => boolean): boolean {
  try {
    return check();
  } catch {
    return false;
  }
}

export function Unsupported({ missing }: { missing: string[] }) {
  return (
    <main className={styles.page}>
      <Duck size={120} />
      <h1>This browser is missing something DuckCode needs</h1>
      <ul>
        {missing.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>
      <p>The current versions of Chrome, Edge, Firefox and Safari have all of it. Private windows sometimes switch storage off.</p>
    </main>
  );
}

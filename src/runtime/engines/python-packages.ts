import assets from 'virtual:runtime-assets';
import { assetSource } from '../asset-source';
import type { AssetSource, AssetStore } from '../assets';
import { PACKAGE_HOST, PACKAGES_URL } from '../packages-url';
import { canonicalName } from '../python-names';
import type { Run } from '../run';

/**
 * Packages of the Pyodide collection: NumPy, pandas, Matplotlib and a few hundred
 * more. They are the only thing DuckCode loads from a third party, only when a
 * program imports them, and only if their SHA-256 matches Pyodide's lock file.
 */
export const LOCK_FILE = assetSource(assets['pyodide-lock.json']!);

const MAX_PARALLEL = 6;

export interface PythonPackage {
  name: string;
  version: string;
  /** "package", "shared_library" and a few others. */
  package_type: string;
  file_name: string;
  sha256: string;
  depends: string[];
  imports: string[];
}

/** By canonical name: "scikit-learn", not "scikit_learn". */
export type PackageIndex = Map<string, PythonPackage>;

let index: PackageIndex | null = null;

export async function loadPackageIndex(store: AssetStore): Promise<PackageIndex> {
  if (index) return index;
  const lock = JSON.parse(new TextDecoder().decode(await store.load(LOCK_FILE))) as {
    packages: Record<string, PythonPackage>;
  };
  return (index = new Map(Object.values(lock.packages).map((entry) => [canonicalName(entry.name), entry])));
}

/** The packages together with everything they depend on. */
export function withDependencies(names: string[], packages: PackageIndex): PythonPackage[] {
  const wanted = new Map<string, PythonPackage>();
  const add = (name: string): void => {
    const entry = packages.get(canonicalName(name));
    if (!entry) throw new Error(`“${name.slice(0, 100)}” is not in the Pyodide package collection.`);
    if (wanted.has(entry.name)) return;
    wanted.set(entry.name, entry);
    entry.depends.forEach(add);
  };
  names.forEach(add);
  return [...wanted.values()];
}

export function packageSource({ file_name, sha256 }: PythonPackage): AssetSource {
  return { url: PACKAGES_URL + file_name, bytes: null, sha256 };
}

/** Downloads packages into the local cache and returns their files. */
export async function fetchPackages(
  wanted: PythonPackage[],
  store: AssetStore,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (loaded: number) => void } = {},
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  const queue = [...wanted];
  const loaded = new Map<string, number>();
  const work = async (): Promise<void> => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const { file_name: file } = entry;
      files[file] = await store.load(packageSource(entry), {
        signal,
        onProgress: (bytes, _, network) => {
          if (!network) return;
          loaded.set(file, bytes);
          onProgress?.([...loaded.values()].reduce((sum, part) => sum + part, 0));
        },
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, wanted.length) }, work));
  return files;
}

/** Answers a program's request for packages. The names come from the sandbox. */
export class PackageProvider {
  readonly #run: Run;
  readonly #store: AssetStore;
  readonly #sent = new Set<string>();

  constructor(run: Run, store: AssetStore) {
    this.#run = run;
    this.#store = store;
  }

  async provide(params: unknown): Promise<Record<string, Uint8Array>> {
    if (!Array.isArray(params) || !params.every((name) => typeof name === 'string')) throw new Error('Expected package names.');
    const packages = await loadPackageIndex(this.#store);
    const wanted = withDependencies(params, packages).filter(({ name }) => !this.#sent.has(name));
    for (const { name } of wanted) this.#sent.add(name);

    const cached = await this.#store.isCached(wanted.map(packageSource));
    const names = params.join(', ');
    this.#run.phase('installing', cached ? names : `${names} from ${PACKAGE_HOST}`);
    const files = await fetchPackages(wanted, this.#store, {
      signal: this.#run.signal,
      onProgress: (loaded) => this.#run.emit({ type: 'progress', label: names, loaded, total: null }),
    });
    if (this.#run.started) this.#run.phase('running');
    return files;
  }
}

import { AssetStore, type LoadOptions } from './assets';
import { fetchPackages, loadPackageIndex, packageSource, withDependencies } from './engines/python-packages';

/**
 * What `pip` can do here. Programs get their packages by importing them; this is
 * for people who want to look around or be prepared for working offline.
 */
export interface PackageInfo {
  name: string;
  version: string;
  /** Downloaded, together with everything it depends on. */
  installed: boolean;
}

const store = new AssetStore();

/** All packages of the Pyodide collection by name, without test suites and plain C libraries. */
export async function listPackages(): Promise<PackageInfo[]> {
  const [index, cached] = await Promise.all([loadPackageIndex(store), store.cachedUrls()]);
  return [...index.values()]
    .filter(({ name, package_type }) => package_type === 'package' && !name.endsWith('-tests'))
    .map(({ name, version }) => ({
      name,
      version,
      installed: withDependencies([name], index).every((entry) => cached.has(packageSource(entry).url)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/**
 * Downloads packages with their dependencies and checks them. Returns what was
 * needed in total. Rejects with a sentence for the user, for unknown names too.
 */
export async function installPackages(names: string[], options: Pick<LoadOptions, 'signal'> = {}): Promise<PackageInfo[]> {
  const wanted = withDependencies(names, await loadPackageIndex(store));
  await fetchPackages(wanted, store, options);
  return wanted.map(({ name, version }) => ({ name, version, installed: true }));
}

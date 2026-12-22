import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { database } from '../../../src/vfs/db';
import { PersistentFs } from '../../../src/vfs/persistent-fs';
import {
  createBackup,
  createProject,
  deleteProject,
  duplicateProject,
  eraseEverything,
  eraseExpiredProjects,
  eraseProject,
  listBackups,
  listBin,
  listDeletedProjects,
  listProjects,
  openProject,
  restoreBackup,
  restoreFromBin,
  restoreProject,
} from '../../../src/vfs/projects';

const make = (name: string, files: Record<string, string>) =>
  createProject({
    name,
    snapshot: { files: Object.entries(files).map(([path, content]) => ({ path, content })), dirs: [] },
    origin: { type: 'template', template: 'test' },
    trusted: true,
  });

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(eraseEverything);

describe('project persistence', () => {
  it('stores every kind of change and reads it back', async () => {
    const { id } = await make('demo', { '/main.py': 'print(1)', '/lib/a.py': 'a', '/lib/b.py': 'b' });
    const { fs } = await openProject(id);
    fs.writeFile('/main.py', 'print(2)');
    fs.move('/lib', '/pkg/lib');
    fs.remove('/pkg/lib/a.py');
    fs.writeFile('/data.bin', Uint8Array.of(0, 255, 1));
    fs.mkdir('/empty');
    await fs.flush();
    expect(fs.saveStatus.state).toBe('saved');

    const again = await PersistentFs.load(id);
    expect(again.walk().map((s) => s.path)).toEqual(fs.walk().map((s) => s.path));
    expect(again.readText('/main.py')).toBe('print(2)');
    expect(again.exists('/lib')).toBe(false);
    expect([...again.readBytes('/data.bin')]).toEqual([0, 255, 1]);
    expect(again.stat('/empty')?.kind).toBe('dir');
  });

  it('survives delete and re-create of the same path in one go', async () => {
    const { id } = await make('demo', { '/a/x.txt': 'old', '/ab.txt': 'neighbour' });
    const { fs } = await openProject(id);
    fs.remove('/a', { recursive: true });
    fs.writeFile('/a/x.txt', 'new');
    await fs.flush();
    const again = await PersistentFs.load(id);
    expect(again.readText('/a/x.txt')).toBe('new');
    expect(again.readText('/ab.txt')).toBe('neighbour');
  });

  it('keeps projects apart', async () => {
    const one = await make('one', { '/same.txt': '1' });
    const two = await make('two', { '/same.txt': '2' });
    const { fs } = await openProject(one.id);
    fs.remove('/same.txt');
    await fs.flush();
    expect((await PersistentFs.load(two.id)).readText('/same.txt')).toBe('2');
    await eraseProject(one.id);
    expect((await listProjects()).map((p) => p.name)).toEqual(['two']);
    expect((await PersistentFs.load(two.id)).readText('/same.txt')).toBe('2');
  });

  it('recognises what a project is about', async () => {
    expect((await make('a', { '/index.html': '', '/a.js': '', '/b.js': '' })).mainType).toBe('.html');
    expect((await make('b', { '/a.py': '', '/README.md': '', '/x.json': '' })).mainType).toBe('.py');
    expect((await make('c', { '/README.md': '' })).mainType).toBe('.md');
    expect((await make('d', {})).mainType).toBeNull();
  });

  it('duplicates into an independent project', async () => {
    const source = await make('demo', { '/a.txt': 'a' });
    const copy = await duplicateProject(source.id);
    const { fs } = await openProject(copy.id);
    fs.writeFile('/a.txt', 'changed');
    await fs.flush();
    expect(copy.name).toBe('demo copy');
    expect((await PersistentFs.load(source.id)).readText('/a.txt')).toBe('a');
  });
});

describe('recovery', () => {
  it('brings deleted files back without overwriting newer ones', async () => {
    const { id } = await make('demo', { '/notes/a.txt': 'first' });
    const { fs } = await openProject(id);
    fs.remove('/notes', { recursive: true });
    await settle();
    fs.writeFile('/notes', 'a file with the same name');

    const [entry] = await listBin(id);
    expect(entry).toMatchObject({ path: '/notes', kind: 'dir' });
    const restored = await restoreFromBin(fs, entry!);
    expect(restored).toBe('/notes (restored)');
    expect(fs.readText('/notes (restored)/a.txt')).toBe('first');
    expect(fs.readText('/notes')).toBe('a file with the same name');
    expect(await listBin(id)).toHaveLength(0);
  });

  it('puts a file back in place when its spot is free', async () => {
    const { id } = await make('demo', { '/a/deep/file.txt': 'x' });
    const { fs } = await openProject(id);
    fs.remove('/a', { recursive: true });
    await settle();
    expect(await restoreFromBin(fs, (await listBin(id))[0]!)).toBe('/a');
    expect(fs.readText('/a/deep/file.txt')).toBe('x');
  });

  it('restores a backup exactly and backs up the current state first', async () => {
    const { id } = await make('demo', { '/a.txt': 'v1', '/dir/b.txt': 'b' });
    const { fs } = await openProject(id);
    const backup = await createBackup(fs, 'My backup');
    fs.writeFile('/a.txt', 'v2');
    fs.writeFile('/extra/new.txt', 'n');
    fs.remove('/dir', { recursive: true });

    await restoreBackup(fs, backup);
    expect(fs.walk().map((s) => s.path)).toEqual(['/dir', '/dir/b.txt', '/a.txt']);
    expect(fs.readText('/a.txt')).toBe('v1');
    const labels = (await listBackups(id)).map((b) => b.label);
    expect(labels).toContain('Before restoring a backup');

    const reloaded = await PersistentFs.load(id);
    expect(reloaded.walk().map((s) => s.path)).toEqual(['/dir', '/dir/b.txt', '/a.txt']);
  });

  it('limits automatic backups and never drops manual ones', async () => {
    const { id } = await make('demo', { '/a.txt': 'a' });
    const { fs } = await openProject(id);
    await createBackup(fs, 'Mine');
    for (let i = 0; i < 12; i++) await createBackup(fs, `auto ${i}`, true);
    const backups = await listBackups(id);
    expect(backups.filter((b) => b.automatic)).toHaveLength(8);
    expect(backups.some((b) => b.label === 'Mine')).toBe(true);
  });

  it('moves projects to the bin and erases them only after 30 days', async () => {
    const { id } = await make('demo', { '/a.txt': 'a' });
    await deleteProject(id);
    expect(await listProjects()).toHaveLength(0);
    expect(await listDeletedProjects()).toHaveLength(1);
    await expect(openProject(id)).rejects.toThrow(/doesn’t exist/);

    await eraseExpiredProjects(Date.now() + 29 * 86_400_000);
    await restoreProject(id);
    expect((await openProject(id)).fs.readText('/a.txt')).toBe('a');

    await deleteProject(id);
    await eraseExpiredProjects(Date.now() + 31 * 86_400_000);
    expect(await listDeletedProjects()).toHaveLength(0);
    expect(await (await database()).count('files')).toBe(0);
  });
});

import assets from 'virtual:runtime-assets';
import { assetSource } from '../asset-source';
import type { WorkerSpec } from '../sandbox';

/** What makes up the Python engine itself, without any packages. */
export const PYTHON_FILES: WorkerSpec['assets'] = [
  { id: 'pyodide.asm.wasm', compile: true },
  { id: 'pyodide.asm.mjs' },
  { id: 'python_stdlib.zip' },
  { id: 'pyodide-lock.json' },
].map((file) => ({ ...file, source: assetSource(assets[file.id]!) }));

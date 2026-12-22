import type { Diagnostic } from '../../shared/types';

/** Between the app and the bundler worker. Both sides are trusted code. */

export interface BundleRequest {
  entry: string;
  /** Text files only, by path. */
  files: Map<string, string>;
  /** Allows imports from https addresses. */
  network: boolean;
}

export interface BundleResult {
  /** Null when there were errors. */
  output: { code: string; sourceMap: string } | null;
  diagnostics: Diagnostic[];
  /** The errors as text, with the source line, for the terminal. */
  report: string;
}

export interface TransformRequest {
  path: string;
  source: string;
  /** Raw content of the project's tsconfig.json, if there is one. */
  tsconfig?: string;
}

export interface TransformResult {
  output: { code: string; sourceMap: string } | null;
  diagnostics: Diagnostic[];
}

export type BundlerCall =
  | { type: 'start'; wasm: ArrayBuffer }
  | { type: 'bundle'; request: BundleRequest }
  | { type: 'transform'; request: TransformRequest };

export interface BundlerMessage {
  id: number;
  call: BundlerCall;
}

export type BundlerReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

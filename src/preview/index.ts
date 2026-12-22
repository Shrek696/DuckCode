import { DuckPreviewSession } from './session';
import type { PreviewSession } from './types';

/** Creates a preview. It shows one page at a time and starts out empty. */
export function createPreviewSession(): PreviewSession {
  return new DuckPreviewSession();
}

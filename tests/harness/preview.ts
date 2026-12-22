import { createPreviewSession } from '../../src/preview';
import type { PreviewEvent, PreviewOptions, PreviewSession } from '../../src/preview/types';
import type { FileContent, FileSnapshot } from '../../src/shared/types';

/** Lets the browser tests drive a preview and see all it reports. */
let session: PreviewSession | null = null;
let holder: HTMLElement | null = null;
let events: PreviewEvent[] = [];

export type SiteFiles = Record<string, FileContent>;

function snapshotOf(files: SiteFiles): FileSnapshot {
  return { files: Object.entries(files).map(([path, content]) => ({ path, content })), dirs: [] };
}

export const preview = {
  /** Starts over with a new session and shows a page. */
  async open(files: SiteFiles, entry = '/index.html', options: Partial<PreviewOptions> = {}): Promise<PreviewEvent[]> {
    preview.close();
    session = createPreviewSession();
    session.on((event) => events.push(event));
    preview.mount();
    return preview.load(files, entry, options);
  },

  /** Shows a page in the session there is. Returns what it reported so far. */
  async load(files: SiteFiles, entry = '/index.html', options: Partial<PreviewOptions> = {}): Promise<PreviewEvent[]> {
    await session!.load(snapshotOf(files), entry, { network: false, loopGuard: true, ...options });
    return events;
  },

  mount(): void {
    holder?.remove();
    holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;top:0;left:0;width:800px;height:600px';
    document.body.append(holder);
    session!.mount(holder);
  },

  close(): void {
    session?.dispose();
    holder?.remove();
    session = holder = null;
    events = [];
  },

  stop: (): void => session!.stop(),
  state: () => session!.state,
  events: (): PreviewEvent[] => events,
};

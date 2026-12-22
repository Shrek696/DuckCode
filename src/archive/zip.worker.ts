import type { FileSnapshot } from '../shared/types';
import { unpack } from './read-zip';
import { ArchiveError, type ArchiveErrorCode, type ArchiveImport, type ArchiveLimits } from './types';
import { pack } from './write-zip';

/** Packs or unpacks once. The page ends the worker afterwards, which frees all of its memory. */
export type ZipRequest =
  | { type: 'read'; bytes: Uint8Array; limits?: Partial<ArchiveLimits> }
  | { type: 'write'; snapshot: FileSnapshot; rootFolder?: string };

export type ZipReply =
  | { ok: true; value: ArchiveImport | Uint8Array }
  | { ok: false; code: ArchiveErrorCode | null; message: string };

const reply = (message: ZipReply, transfer: Transferable[] = []): void => self.postMessage(message, { transfer });

self.onmessage = ({ data }: MessageEvent<ZipRequest>) => {
  try {
    if (data.type === 'write') {
      const value = pack(data.snapshot, data.rootFolder);
      reply({ ok: true, value }, [value.buffer]);
      return;
    }
    const value = unpack(data.bytes, data.limits);
    const buffers = value.snapshot.files.flatMap(({ content }) => (typeof content === 'string' ? [] : [content.buffer]));
    reply({ ok: true, value }, [...new Set(buffers)] as ArrayBuffer[]);
  } catch (error) {
    reply({
      ok: false,
      code: error instanceof ArchiveError ? error.code : null,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

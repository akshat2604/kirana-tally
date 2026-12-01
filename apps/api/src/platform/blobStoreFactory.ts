import type { AppConfig } from '../config.js';
import { FileBlobStore, S3BlobStore, type BlobStore } from './blobStore.js';

/** The blob store the config asks for: a folder (default, `voiceLogDir`) or an S3/Spaces bucket. */
export function createBlobStore(config: Pick<AppConfig, 'blobStore' | 'voiceLogDir'>): BlobStore {
  const settings = config.blobStore;
  if (settings.kind === 's3') return new S3BlobStore(settings);
  return new FileBlobStore(config.voiceLogDir);
}

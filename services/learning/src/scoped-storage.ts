import { createHash } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { MAX_THUMBNAIL_BYTES, ObjectStorage, S3ObjectStorage, validateImage, type ImageMime, type S3Objects } from './media';
import { localCheck, reviewedGate } from './runtime-boundary';

// A supplied S3/MinIO client must use independently provisioned private,
// bucket/prefix-limited credentials. This adapter never provisions buckets/ACLs.
export function createReviewedThumbnailStorage(env: NodeJS.ProcessEnv, options: {
  bucket: string; client: S3Objects; assertCurrent(): void;
  authorize(key: string, operation: 'PUT' | 'GET'): void;
}): ObjectStorage {
  const current = reviewedGate(env, options?.assertCurrent?.bind(options));
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(options?.bucket ?? '') ||
      typeof options?.authorize !== 'function' || typeof options.client?.putObject !== 'function' ||
      typeof options.client?.getObject !== 'function') throw new Error('Scoped storage configuration required');
  const allow = options.authorize.bind(options);
  const storage = new S3ObjectStorage(options.client, options.bucket);
  const check = (key: string, operation: 'PUT' | 'GET') => {
    current();
    if (!/^learning\/thumbnails\/[a-f0-9]{64}$/.test(key)) throw new ServiceUnavailableException('Storage namespace denied');
    localCheck(() => allow(key, operation));
  };
  current();
  return Object.freeze({
    async put(key: string, bytes: Buffer, mime: ImageMime) {
      check(key, 'PUT'); const data = validateImage(bytes, mime);
      if (key !== 'learning/thumbnails/' + createHash('sha256').update(data).digest('hex'))
        throw new ServiceUnavailableException('Storage content binding denied');
      const version = await storage.put(key, data, mime); check(key, 'PUT'); return version;
    },
    async get(key: string, version: string) {
      check(key, 'GET');
      if (typeof version !== 'string' || !/^[\x21-\x7e]{1,1024}$/.test(version))
        throw new ServiceUnavailableException('Storage version required');
      const bytes = await storage.get(key, version); check(key, 'GET');
      if (bytes.length > MAX_THUMBNAIL_BYTES ||
          key !== 'learning/thumbnails/' + createHash('sha256').update(bytes).digest('hex'))
        throw new ServiceUnavailableException('Storage content binding denied');
      return bytes;
    },
  });
}

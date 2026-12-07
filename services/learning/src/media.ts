import { BadRequestException, ConflictException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { CatalogAuthority } from './catalog';

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type Thumbnail = Readonly<{ key: string; versionId: string; contentType: ImageMime; size: number; sha256: string }>;
export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
export function safeVideoUrl(input: unknown): string {
  if (typeof input !== 'string' || input.length > 2048 || input !== input.trim() ||
      !input.startsWith('https://') || /[\s\\]/.test(input)) throw new BadRequestException('HTTPS video URL required');
  let parsed: URL;
  try { parsed = new URL(input); } catch { throw new BadRequestException('Invalid video URL'); }
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) throw new BadRequestException('Invalid video URL');
  return parsed.href;
}
export function validateImage(bytes: Uint8Array, mime: ImageMime): Buffer {
  if (!['image/jpeg','image/png','image/webp'].includes(mime)) throw new BadRequestException('Unsupported thumbnail MIME');
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12 || bytes.byteLength > MAX_THUMBNAIL_BYTES) {
    throw new BadRequestException('Thumbnail size must be between 12 bytes and 2 MiB');
  }
  const data = Buffer.from(bytes);
  const png = data.length >= 45 && data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
    data.readUInt32BE(8) === 13 && data.toString('ascii',12,16) === 'IHDR' &&
    data.readUInt32BE(16) > 0 && data.readUInt32BE(20) > 0 &&
    data.subarray(-8,-4).toString('ascii') === 'IEND';
  const jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255 &&
    data[data.length-2] === 255 && data[data.length-1] === 217;
  const webp = data.toString('ascii',0,4) === 'RIFF' && data.readUInt32LE(4) === data.length-8 &&
    data.toString('ascii',8,12) === 'WEBP' && data.length >= 20 &&
    ['VP8 ','VP8L','VP8X'].includes(data.toString('ascii',12,16));
  if (!({ 'image/png': png, 'image/jpeg': jpeg, 'image/webp': webp }[mime])) throw new BadRequestException('Thumbnail MIME/signature mismatch');
  return data;
}
export class ObjectStorage {
  async put(_key: string, _bytes: Buffer, _mime: ImageMime): Promise<string> { throw new ServiceUnavailableException('Object storage unavailable'); }
  async get(_key: string, _versionId: string): Promise<Buffer> { throw new ServiceUnavailableException('Object storage unavailable'); }
}
// Compatible with the AWS SDK v3 aggregated S3 client (also MinIO endpoints).
export interface S3Objects {
  putObject(input: { Bucket: string; Key: string; Body: Buffer; ContentType: string; IfNoneMatch: string }): Promise<{ VersionId?: string }>;
  getObject(input: { Bucket: string; Key: string; VersionId?: string }): Promise<{ Body?: { transformToByteArray(): Promise<Uint8Array> } }>;
}
export class S3ObjectStorage extends ObjectStorage {
  constructor(private readonly client: S3Objects, private readonly bucket: string) {
    super();
    if (!bucket.trim()) throw new Error('Storage bucket required');
  }
  async put(key: string, bytes: Buffer, mime: ImageMime): Promise<string> {
    try {
      const result = await this.client.putObject({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: mime, IfNoneMatch: '*' });
      return result.VersionId || 'immutable-key';
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 412) {
        const existing = await this.get(key, 'immutable-key');
        if (existing.equals(bytes)) return 'immutable-key';
      }
      throw new ServiceUnavailableException('Object storage outcome unavailable');
    }
  }
  async get(key: string, versionId: string): Promise<Buffer> {
    try {
      const result = await this.client.getObject({ Bucket: this.bucket, Key: key, ...(versionId === 'immutable-key' ? {} : { VersionId: versionId }) });
      if (!result.Body) throw new Error();
      return Buffer.from(await result.Body.transformToByteArray());
    } catch { throw new ServiceUnavailableException('Object storage unavailable'); }
  }
}
function uuid(value: string) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw new BadRequestException('Invalid identifier');
}
export class CourseThumbnails {
  constructor(private readonly pool: Pool, private readonly authority = new CatalogAuthority(), private readonly storage: ObjectStorage = new ObjectStorage()) {}
  async upload(proof: unknown, operationId: string, courseId: string, expectedRevision: number, mime: ImageMime, file: Uint8Array) {
    uuid(operationId); uuid(courseId);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1 || expectedRevision >= 2147483647) throw new BadRequestException('Invalid revision');
    const bytes = validateImage(file,mime);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const scope = await this.authority.callerScope(proof);
    if (typeof scope !== 'string' || !scope.trim() || scope.length > 255) throw new ServiceUnavailableException('Authority unavailable');
    const binding = JSON.stringify({ courseId, expectedRevision, mime, sha256 });
    const check = async (attach?: Thumbnail) => {
      const tx = await this.pool.connect();
      try {
        await tx.query('BEGIN');
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([scope,operationId])]);
        await this.authority.require(proof,'ATTEMPT',courseId,tx);
        const prior = await tx.query('SELECT binding,result FROM learning_thumbnail_operation WHERE caller_scope=$1 AND operation_id=$2',[scope,operationId]);
        if (prior.rows[0]) {
          if (prior.rows[0].binding !== binding) throw new ConflictException('Operation binding conflict');
          await this.authority.require(proof,'DISCLOSE',courseId,tx);
          await tx.query('COMMIT'); return prior.rows[0].result;
        }
        const reused = await tx.query('SELECT 1 FROM learning_catalog_operation WHERE caller_scope=$1 AND operation_id=$2',[scope,operationId]);
        if (reused.rows.length) throw new ConflictException('Operation binding conflict');
        const course = await tx.query('SELECT state,revision FROM learning_course WHERE id=$1 FOR UPDATE',[courseId]);
        await this.authority.require(proof,'UPLOAD_THUMBNAIL',courseId,tx);
        if (course.rows[0]?.state !== 'DRAFT' || course.rows[0].revision !== expectedRevision) throw new ConflictException('Draft revision required');
        await this.authority.require(proof,'DISCLOSE',courseId,tx);
        if (!attach) { await tx.query('COMMIT'); return null; }
        const result = { courseId, revision: expectedRevision+1, thumbnail: attach };
        await tx.query('UPDATE learning_course SET thumbnail=$2,revision=revision+1 WHERE id=$1',[courseId,JSON.stringify(attach)]);
        await tx.query('INSERT INTO learning_thumbnail_operation VALUES($1,$2,$3,$4)',[scope,operationId,binding,JSON.stringify(result)]);
        await tx.query('INSERT INTO learning_catalog_operation VALUES($1,$2,$3,$4)',[scope,operationId,JSON.stringify({action:'UPLOAD_THUMBNAIL',...JSON.parse(binding)}),JSON.stringify(result)]);
        await tx.query('INSERT INTO learning_catalog_audit(caller_scope,operation_id,course_id,action,revision) VALUES($1,$2,$3,$4,$5)',[scope,operationId,courseId,'UPLOAD_THUMBNAIL',result.revision]);
        await tx.query('COMMIT'); return result;
      } catch (error) {
        await tx.query('ROLLBACK').catch(()=>{});
        if (error instanceof HttpException) throw error;
        throw new ServiceUnavailableException('Thumbnail attachment outcome unavailable');
      } finally { tx.release(); }
    };
    const prior = await check();
    if (prior) return prior;
    // Content-addressed immutable key. Failed attachment can leave an orphan;
    // never delete it on uncertainty because attachment may have committed.
    const key = 'learning/thumbnails/' + sha256;
    const versionId = await this.storage.put(key,bytes,mime).catch(()=>{throw new ServiceUnavailableException('Object storage outcome unavailable');});
    if (!versionId || typeof versionId !== 'string' || versionId.length > 1024) throw new ServiceUnavailableException('Invalid storage receipt');
    return check({ key,versionId,contentType:mime,size:bytes.length,sha256 });
  }
  async retrieve(proof: unknown, courseId: string): Promise<{ bytes: Buffer; contentType: ImageMime }> {
    uuid(courseId);
    const tx = await this.pool.connect();
    let asset: Thumbnail;
    try {
      await tx.query('BEGIN');
      await this.authority.require(proof,'READ_THUMBNAIL',courseId,tx);
      const result = await tx.query("SELECT v.thumbnail FROM learning_course c JOIN learning_course_version v ON v.course_id=c.id AND v.revision=c.published_revision WHERE c.id=$1 AND c.state='PUBLISHED'",[courseId]);
      asset = result.rows[0]?.thumbnail;
      if (!asset) throw new ConflictException('Published thumbnail unavailable');
      await tx.query('COMMIT');
    } catch(error) { await tx.query('ROLLBACK').catch(()=>{}); throw error; } finally { tx.release(); }
    const bytes = await this.storage.get(asset.key,asset.versionId).catch(()=>{throw new ServiceUnavailableException('Object storage unavailable');});
    if (bytes.length !== asset.size || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new ServiceUnavailableException('Thumbnail integrity failure');
    validateImage(bytes,asset.contentType);
    // Revalidate disclosure after storage I/O; no transaction spans the download.
    const disclosure = await this.pool.connect();
    try {
      await disclosure.query('BEGIN');
      await this.authority.require(proof,'DISCLOSE',courseId,disclosure);
      const current = await disclosure.query("SELECT 1 FROM learning_course WHERE id=$1 AND state='PUBLISHED' AND thumbnail=$2::jsonb",[courseId,JSON.stringify(asset)]);
      if (!current.rows.length) throw new ConflictException('Published thumbnail unavailable');
      await disclosure.query('COMMIT');
    } catch(error) { await disclosure.query('ROLLBACK').catch(()=>{}); throw error; } finally { disclosure.release(); }
    return { bytes,contentType:asset.contentType };
  }
}

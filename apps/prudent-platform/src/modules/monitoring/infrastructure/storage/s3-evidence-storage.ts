import { createHash } from 'node:crypto';
import {
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import type { EvidenceStorage } from '../../application/ports/evidence-storage.port';

const SHA256 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type S3EvidenceStorageOptions = {
  /** e.g. `https://<account>.r2.cloudflarestorage.com` for Cloudflare R2. */
  endpoint: string;
  /** R2 takes `auto`. */
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Path-style URLs (`<endpoint>/<bucket>/<key>`): needed by local S3 servers, harmless on R2. */
  forcePathStyle: boolean;
};

/**
 * Evidence in a private S3-compatible bucket (Cloudflare R2 deployed, ADR-032), under
 * `<tenantId>/<aa>/<sha256>` as on disk.
 *
 * - **Never overwrites a stored file.** A write is conditional (`If-None-Match: *`); when the key
 *   is taken, the stored bytes are read and re-hashed, and only a copy that no longer matches its
 *   name is replaced, so uploading the file again repairs it.
 * - **Checked in transit and at rest.** Each write carries `Content-MD5`, so the store refuses
 *   bytes damaged on the way; each read re-hashes, so a changed object is refused, not served.
 * - The bucket stays private: no ACL is set and nothing is ever addressed by a public URL. Files
 *   reach a reader only through the API, after the same access checks as on disk.
 */
export class S3EvidenceStorage implements EvidenceStorage {
  private readonly s3: S3Client;
  private readonly bucket: string;

  constructor(options: S3EvidenceStorageOptions) {
    this.bucket = options.bucket;
    this.s3 = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
      // Send and check the SDK's own checksums only where an operation requires them: we carry
      // Content-MD5 and verify SHA-256 ourselves, and S3-compatible stores differ in the rest.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async put(tenantId: string, bytes: Buffer): Promise<string> {
    const sha256 = hashOf(bytes);
    const key = keyFor(tenantId, sha256);
    try {
      await this.write(key, bytes, true);
    } catch (e) {
      if (!isStatus(e, 412)) throw e;
      // Already stored. Keep it if it is intact; replace it only if it is not.
      if (!(await this.intact(key, sha256))) await this.write(key, bytes, false);
    }
    return sha256;
  }

  async get(tenantId: string, sha256: string): Promise<Buffer> {
    const bytes = await this.read(keyFor(tenantId, sha256));
    if (hashOf(bytes) !== sha256)
      throw new Error(`evidence ${sha256} in tenant ${tenantId} no longer matches its hash`);
    return bytes;
  }

  private async write(key: string, bytes: Buffer, onlyIfAbsent: boolean): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: bytes,
        ContentLength: bytes.length,
        ContentType: 'application/octet-stream',
        ContentMD5: createHash('md5').update(bytes).digest('base64'),
        ...(onlyIfAbsent ? { IfNoneMatch: '*' } : {}),
      }),
    );
  }

  private async read(key: string): Promise<Buffer> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }

  private async intact(key: string, sha256: string): Promise<boolean> {
    try {
      return hashOf(await this.read(key)) === sha256;
    } catch (e) {
      if (e instanceof NoSuchKey || isStatus(e, 404)) return false;
      throw e;
    }
  }
}

/** Both parts are checked, so neither can address another tenant's objects. */
export function keyFor(tenantId: string, sha256: string): string {
  if (!UUID.test(tenantId)) throw new Error('not a tenant id');
  if (!SHA256.test(sha256)) throw new Error('not a sha256');
  return `${tenantId}/${sha256.slice(0, 2)}/${sha256}`;
}

const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const isStatus = (e: unknown, status: number) =>
  e instanceof S3ServiceException && e.$metadata.httpStatusCode === status;

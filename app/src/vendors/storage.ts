import { randomBytes } from 'node:crypto';
import type { StorageVendor, PutPhotoInput } from './types';
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';

const slog = logger('storage');

class StubStorage implements StorageVendor {
  async putPhoto(input: PutPhotoInput): Promise<{ fileRef: string; presignedPutUrl?: string }> {
    const token = randomBytes(6).toString('hex');
    const fileRef = `stub://${input.kind}/${input.ref ?? 'anon'}/${token}`;
    slog.debug({ kind: input.kind, fileRef, ref: input.ref }, 'stub putPhoto');
    recordCost({ vendor: 'storage', op: 'putPhoto', costRupiah: 0, ref: input.ref });
    return { fileRef };
  }

  async getPhotoUrl(fileRef: string): Promise<string | null> {
    if (!fileRef || fileRef.startsWith('stub://')) return null;
    return null;
  }
}

/**
 * Live Cloudflare R2 storage (S3-compatible). Active when STORAGE_LIVE=true.
 * Uses a PRIVATE bucket — clients never access R2 directly; they upload via
 * a short-lived presigned PUT URL (5 min) and view via a presigned GET URL (15 min).
 * AWS SDK modules are dynamically imported so they don't bloat the client bundle
 * (the class is only instantiated server-side when STORAGE_LIVE=true).
 */
class LiveS3Storage implements StorageVendor {
  private readonly bucket: string;
  private readonly endpoint: string;
  private readonly region: string;
  private readonly credentials: { accessKeyId: string; secretAccessKey: string };
  private _s3: unknown = null;

  constructor() {
    const bucket = process.env.S3_BUCKET;
    const endpoint = process.env.S3_ENDPOINT;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
    if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'STORAGE_LIVE=true but S3_BUCKET / S3_ENDPOINT / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY missing',
      );
    }
    this.bucket = bucket;
    this.endpoint = endpoint;
    this.region = process.env.S3_REGION ?? 'auto';
    this.credentials = { accessKeyId, secretAccessKey };
  }

  private async s3() {
    if (!this._s3) {
      const { S3Client } = await import('@aws-sdk/client-s3');
      this._s3 = new S3Client({
        region: this.region,
        endpoint: this.endpoint,
        credentials: this.credentials,
      });
    }
    return this._s3;
  }

  async putPhoto(input: PutPhotoInput): Promise<{ fileRef: string; presignedPutUrl?: string }> {
    const token = randomBytes(6).toString('hex');
    const fileRef = `${input.kind}/${input.ref ?? 'anon'}/${Date.now()}-${token}`;
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: fileRef,
      ContentType: input.contentType ?? 'application/octet-stream',
    });
    const presignedPutUrl = await getSignedUrl(await this.s3() as Parameters<typeof getSignedUrl>[0], cmd, { expiresIn: 300 });
    recordCost({ vendor: 'storage', op: 'putPhoto', costRupiah: 0, ref: input.ref });
    slog.debug({ kind: input.kind, fileRef }, 'r2 putPhoto presigned');
    return { fileRef, presignedPutUrl };
  }

  async getPhotoUrl(fileRef: string, ttlSec = 900): Promise<string | null> {
    if (!fileRef || fileRef.startsWith('stub://')) return null;
    try {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3');
      const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
      const cmd = new GetObjectCommand({ Bucket: this.bucket, Key: fileRef });
      return await getSignedUrl(await this.s3() as Parameters<typeof getSignedUrl>[0], cmd, { expiresIn: ttlSec });
    } catch (e) {
      slog.warn({ fileRef, err: e }, 'r2 presigned GET failed');
      return null;
    }
  }
}

export const storage: StorageVendor =
  process.env.STORAGE_LIVE === 'true' ? new LiveS3Storage() : new StubStorage();

import { S3Client } from '@aws-sdk/client-s3';
import type { Env } from '../config/env.js';

/**
 * S3 client that works with AWS (no endpoint, role credentials) and MinIO locally
 * (custom endpoint, path-style URLs, static keys from env).
 */
export function createS3(e: Env): S3Client {
  return new S3Client({
    region: e.S3_REGION,
    endpoint: e.S3_ENDPOINT,
    forcePathStyle: e.S3_FORCE_PATH_STYLE,
    credentials:
      e.AWS_ACCESS_KEY_ID && e.AWS_SECRET_ACCESS_KEY
        ? { accessKeyId: e.AWS_ACCESS_KEY_ID, secretAccessKey: e.AWS_SECRET_ACCESS_KEY }
        : undefined,
  });
}

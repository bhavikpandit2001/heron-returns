import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';

/** Where return-form PDFs live. S3 in the app; an in-memory map in tests. */
export interface DocumentStorage {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
}

export function s3Storage(s3: S3Client, bucket: string): DocumentStorage {
  return {
    async put(key, body, contentType) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          // Server-side encryption where the backend supports it (AWS, MinIO); SeaweedFS ignores it.
          ...(process.env.S3_SSE === 'true' ? { ServerSideEncryption: 'AES256' as const } : {}),
        }),
      );
    },
    async get(key) {
      const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!out.Body) throw new Error(`Empty object: ${key}`);
      return out.Body.transformToByteArray();
    },
  };
}

export function memoryStorage(): DocumentStorage & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(key, body) {
      objects.set(key, body);
    },
    async get(key) {
      const body = objects.get(key);
      if (!body) throw new Error(`No such object: ${key}`);
      return body;
    },
  };
}

/** Keys are grouped by organisation; the random part means a key can't be guessed from an id. */
export const documentKey = (orgId: number, returnId: number, token: string) =>
  `org/${orgId}/returns/${returnId}/${token}.pdf`;

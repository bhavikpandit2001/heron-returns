import { Readable } from 'node:stream';
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

/** Where return-form PDFs and CSV exports live. S3 in the app; an in-memory map in tests. */
export interface DocumentStorage {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** Uploads a stream of unknown length (multipart on S3), never holding it all in memory. */
  putStream(key: string, body: Readable, contentType: string): Promise<void>;
  /** Streams an object out. */
  getStream(key: string): Promise<{ body: Readable; size: number | null }>;
}

const sse = () =>
  // Server-side encryption where the backend supports it (AWS, MinIO); SeaweedFS ignores it.
  process.env.S3_SSE === 'true' ? { ServerSideEncryption: 'AES256' as const } : {};

export function s3Storage(s3: S3Client, bucket: string): DocumentStorage {
  return {
    async put(key, body, contentType) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          ...sse(),
        }),
      );
    },
    async get(key) {
      const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!out.Body) throw new Error(`Empty object: ${key}`);
      return out.Body.transformToByteArray();
    },
    async putStream(key, body, contentType) {
      // 5 MB parts, at most 4 in flight: memory stays around 20 MB whatever the file size.
      await new Upload({
        client: s3,
        params: { Bucket: bucket, Key: key, Body: body, ContentType: contentType, ...sse() },
        partSize: 5 * 1024 * 1024,
        queueSize: 4,
      }).done();
    },
    async getStream(key) {
      const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!out.Body) throw new Error(`Empty object: ${key}`);
      return { body: out.Body as Readable, size: out.ContentLength ?? null };
    },
  };
}

export function memoryStorage(): DocumentStorage & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  const get = async (key: string) => {
    const body = objects.get(key);
    if (!body) throw new Error(`No such object: ${key}`);
    return body;
  };
  return {
    objects,
    async put(key, body) {
      objects.set(key, body);
    },
    get,
    async putStream(key, body) {
      const chunks: Buffer[] = [];
      for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
      objects.set(key, Buffer.concat(chunks));
    },
    async getStream(key) {
      const body = await get(key);
      return { body: Readable.from([Buffer.from(body)]), size: body.byteLength };
    },
  };
}

/** Keys are grouped by organisation; the random part means a key can't be guessed from an id. */
export const documentKey = (orgId: number, returnId: number, token: string) =>
  `org/${orgId}/returns/${returnId}/${token}.pdf`;

export const exportKey = (orgId: number, exportId: number, token: string) =>
  `org/${orgId}/exports/${exportId}-${token}.csv`;

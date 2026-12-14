import { createHash, randomBytes } from 'node:crypto';
import type { Knex } from 'knex';
import type { Actor } from '../../core/auth/types.js';
import { HttpError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';
import { isDuplicateKey, scoped } from '../../core/tenancy.js';
import { recordAudit } from '../audit/audit.js';
import { notifyReturnChanged } from '../realtime/notify.js';
import type { ExtractionQueue } from './extractionQueue.js';
import { documentKey, type DocumentStorage } from './storage.js';

/** "%PDF-" must appear in the first 1 KB (the PDF spec allows a little junk before it). */
export function isPdf(buf: Buffer): boolean {
  return buf.subarray(0, 1024).includes('%PDF-');
}

export function checkPdf<F extends { buffer: Buffer; size: number }>(file: F | undefined): F {
  if (!file) throw new HttpError(400, 'FILE_REQUIRED', 'Choose a PDF file to upload.');
  if (file.size === 0) throw new HttpError(400, 'FILE_EMPTY', 'The file is empty.');
  if (!isPdf(file.buffer)) throw new HttpError(400, 'NOT_PDF', 'Only PDF files can be uploaded.');
  return file;
}

/**
 * Creates a return from an uploaded form and queues the reading of it: the one way returns
 * are created, by people in the app and by partners through the public API.
 * With an external reference, creating again with the same one returns the first return
 * (`created: false`), so a partner can safely retry.
 */
export async function createReturnFromPdf(
  deps: { db: Knex; storage: DocumentStorage; queue: ExtractionQueue },
  input: {
    orgId: number;
    actor: Actor;
    file: { buffer: Buffer; size: number; originalname: string };
    externalRef?: string | null;
  },
): Promise<{ id: number; created: boolean }> {
  const { db, storage, queue } = deps;
  const { orgId, actor, file } = input;
  const externalRef = input.externalRef?.trim() || null;

  const existing = async () =>
    externalRef
      ? ((await scoped(db, 'returns', orgId).where({ external_ref: externalRef }).first('id')) as
          { id: number } | undefined)
      : undefined;
  const found = await existing();
  if (found) return { id: Number(found.id), created: false };

  const originalName =
    file.originalname.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 255) || 'return.pdf';

  let returnId: number;
  try {
    returnId = await db.transaction(async (trx) => {
      const [id] = await trx('returns').insert({
        org_id: orgId,
        state: 'requested',
        processing_status: 'queued',
        created_by_user_id: actor.type === 'user' ? actor.userId : null,
        created_by_api_key_id: actor.type === 'api_key' ? actor.apiKeyId : null,
        external_ref: externalRef,
      });
      const key = documentKey(orgId, Number(id), randomBytes(12).toString('hex'));
      // Stored before commit: if S3 fails, the return isn't created either.
      await storage.put(key, file.buffer, 'application/pdf');
      await trx('return_documents').insert({
        org_id: orgId,
        return_id: id,
        s3_key: key,
        original_filename: originalName,
        size_bytes: file.size,
        sha256: createHash('sha256').update(file.buffer).digest('hex'),
        uploaded_by_user_id: actor.type === 'user' ? actor.userId : null,
      });
      await recordAudit(trx, {
        orgId,
        actor,
        entityType: 'return',
        entityId: Number(id),
        action: 'created',
        changes: {
          document: originalName,
          sizeBytes: file.size,
          ...(externalRef ? { externalRef } : {}),
        },
      });
      return Number(id);
    });
  } catch (err) {
    // Two requests with the same reference at once: the second finds the first.
    if (externalRef && isDuplicateKey(err)) {
      const again = await existing();
      if (again) return { id: Number(again.id), created: false };
    }
    throw err;
  }

  try {
    await queue.enqueue({ orgId, returnId });
  } catch (err) {
    // The return exists; reading can be started again from the return page.
    logger.error({ err, returnId }, 'Could not queue extraction');
    await scoped(db, 'returns', orgId).where({ id: returnId }).update({
      processing_status: 'failed',
      processing_error: "Couldn't start reading the form. Try again.",
    });
    await notifyReturnChanged(db, orgId, returnId, actor.type === 'user' ? actor.userId : null);
  }
  return { id: returnId, created: true };
}

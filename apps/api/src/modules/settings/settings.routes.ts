import { orgSettingsSchema, type OrgSettingsDto } from '@heron/shared';
import { Router } from 'express';
import type { Knex } from 'knex';
import { authOf, requirePermission } from '../../core/auth/middleware.js';
import { userActor } from '../../core/auth/types.js';
import { notFound } from '../../core/errors.js';
import { isoRequired } from '../../core/tenancy.js';
import { parse } from '../../core/validate.js';
import { diff, recordAudit } from '../audit/audit.js';
import { afterCommit, orgChanged } from '../realtime/notify.js';

interface OrgRow {
  name: string;
  timezone: string;
  currency: string;
  return_window_days: number;
  refund_deadline_days: number;
  updated_at: Date | string;
}

const toDto = (o: OrgRow): OrgSettingsDto => ({
  name: o.name,
  timezone: o.timezone,
  currency: o.currency,
  returnWindowDays: Number(o.return_window_days),
  refundDeadlineDays: Number(o.refund_deadline_days),
  updatedAt: isoRequired(o.updated_at),
});

const COLUMNS = [
  'name',
  'timezone',
  'currency',
  'return_window_days',
  'refund_deadline_days',
  'updated_at',
];

/**
 * The organisation's timezone, currency, return window N and refund deadline K.
 * N applies to returns submitted after the change; K to parcels received after it (a refund
 * due date is fixed when the parcel is received). Overdue is judged against today's date in
 * the current timezone.
 */
export function settingsRouter(deps: { db: Knex }) {
  const { db } = deps;
  const router = Router();
  router.use(requirePermission('settings:manage'));

  router.get('/', async (req, res) => {
    const org = await db('organisations')
      .where({ id: authOf(req).orgId })
      .first(COLUMNS);
    if (!org) throw notFound('Organisation not found');
    res.json(toDto(org));
  });

  router.put('/', async (req, res) => {
    const auth = authOf(req);
    const input = parse(orgSettingsSchema, req.body);
    const updated = await db.transaction(async (trx) => {
      const before = await trx('organisations')
        .where({ id: auth.orgId })
        .forUpdate()
        .first(COLUMNS);
      if (!before) throw notFound('Organisation not found');
      const changes = diff(
        {
          timezone: before.timezone,
          currency: before.currency,
          returnWindowDays: Number(before.return_window_days),
          refundDeadlineDays: Number(before.refund_deadline_days),
        },
        input,
      );
      if (Object.keys(changes).length > 0) {
        await trx('organisations')
          .where({ id: auth.orgId })
          .update({
            timezone: input.timezone,
            currency: input.currency,
            return_window_days: input.returnWindowDays,
            refund_deadline_days: input.refundDeadlineDays,
            updated_at: trx.fn.now(3),
          });
        await recordAudit(trx, {
          orgId: auth.orgId,
          actor: userActor(auth),
          entityType: 'organisation',
          entityId: auth.orgId,
          action: 'settings_changed',
          changes,
        });
        afterCommit(trx, () => orgChanged(auth.orgId));
      }
      return (await trx('organisations').where({ id: auth.orgId }).first(COLUMNS)) as OrgRow;
    });
    res.json(toDto(updated));
  });

  return router;
}

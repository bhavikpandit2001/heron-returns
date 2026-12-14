import type { Knex } from 'knex';
import { linkTo, queueJob } from '../../core/jobs.js';
import type { EmailJob } from '../../jobs/queues.js';
import { afterCommit } from '../realtime/notify.js';

/**
 * The emails of brief §13. Each is worked out inside the change's transaction (who gets it,
 * what it says) and queued once that commits; the worker sends it over SMTP with retries.
 * Nobody is emailed about something they just did themselves.
 */

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Plain text plus a simple HTML version with one button. */
function compose(opts: {
  to: string[];
  subject: string;
  greeting: string;
  lines: string[];
  action: { label: string; path: string };
}): EmailJob {
  const url = linkTo(opts.action.path);
  const text = [
    opts.greeting,
    '',
    ...opts.lines,
    '',
    `${opts.action.label}: ${url}`,
    '',
    '— Heron Returns',
  ].join('\n');
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1f2933;line-height:1.5">
<p>${escapeHtml(opts.greeting)}</p>
${opts.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('\n')}
<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#1c7c74;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${escapeHtml(opts.action.label)}</a></p>
<p style="color:#7b8794;font-size:12px">Heron Returns</p>
</body></html>`;
  return { to: opts.to, subject: opts.subject, text, html };
}

function send(trx: Knex.Transaction, job: EmailJob) {
  if (job.to.length === 0) return;
  afterCommit(trx, () => queueJob('email', (s) => s.sendEmail(job)));
}

async function returnLabel(trx: Knex.Transaction, orgId: number, returnId: number) {
  const r = await trx('returns')
    .where({ id: returnId, org_id: orgId })
    .first('order_number', 'customer_name');
  const order = r?.order_number ? ` (order ${r.order_number})` : '';
  return { title: `Return #${returnId}${order}`, customer: r?.customer_name as string | null };
}

const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

/** Approvers, when a return needs their approval (on submission, or reassigned to them). */
export async function emailApprovers(
  trx: Knex.Transaction,
  opts: {
    orgId: number;
    returnId: number;
    userIds: number[];
    actorUserId: number | null;
    ruleName: string;
    approvalsRequired: number;
    priority: string;
    reassigned?: boolean;
  },
) {
  const ids = opts.userIds.filter((id) => id !== opts.actorUserId);
  if (ids.length === 0) return;
  const users = await trx('users')
    .where({ org_id: opts.orgId, is_active: true })
    .whereIn('id', ids)
    .select('email', 'name');
  const label = await returnLabel(trx, opts.orgId, opts.returnId);
  const priority = opts.priority === 'normal' ? '' : ` [${opts.priority} priority]`;
  for (const u of users) {
    send(
      trx,
      compose({
        to: [u.email],
        subject: `Approval needed: ${label.title}${priority}`,
        greeting: `Hi ${firstName(u.name)},`,
        lines: [
          opts.reassigned
            ? `${label.title} has been passed to you to approve.`
            : `${label.title} needs your approval.`,
          `The rule "${opts.ruleName}" asks for ${opts.approvalsRequired} approval${opts.approvalsRequired === 1 ? '' : 's'}, each from a different person.`,
          ...(label.customer ? [`Customer: ${label.customer}.`] : []),
        ],
        action: { label: 'Open the return', path: `/returns/${opts.returnId}` },
      }),
    );
  }
}

/** The person who submitted the return, when it is rejected or put on hold. */
export async function emailSubmitter(
  trx: Knex.Transaction,
  opts: {
    orgId: number;
    returnId: number;
    submitterId: number | null;
    actorUserId: number | null;
    outcome: 'rejected' | 'on_hold';
    text: string;
  },
) {
  if (!opts.submitterId || opts.submitterId === opts.actorUserId) return;
  const user = await trx('users')
    .where({ id: opts.submitterId, org_id: opts.orgId, is_active: true })
    .first('email', 'name');
  if (!user) return;
  const label = await returnLabel(trx, opts.orgId, opts.returnId);
  const rejected = opts.outcome === 'rejected';
  send(
    trx,
    compose({
      to: [user.email],
      subject: `${rejected ? 'Rejected' : 'On hold'}: ${label.title}`,
      greeting: `Hi ${firstName(user.name)},`,
      lines: rejected
        ? [`${label.title}, which you submitted, was rejected.`, `Reason: ${opts.text}`]
        : [
            `${label.title}, which you submitted, was put on hold.`,
            `Comment: ${opts.text}`,
            'Make the changes asked for, then submit it again.',
          ],
      action: { label: 'Open the return', path: `/returns/${opts.returnId}` },
    }),
  );
}

/** Every Admin, when a product's stock reaches zero. */
export async function emailOutOfStock(
  trx: Knex.Transaction,
  opts: { orgId: number; productId: number; sku: string; name: string; actorUserId: number | null },
) {
  const admins = await trx('users')
    .where({ org_id: opts.orgId, role: 'admin', is_active: true })
    .modify((q) => {
      if (opts.actorUserId) q.whereNot('id', opts.actorUserId);
    })
    .select('email', 'name');
  for (const a of admins) {
    send(
      trx,
      compose({
        to: [a.email],
        subject: `Out of stock: ${opts.sku} ${opts.name}`,
        greeting: `Hi ${firstName(a.name)},`,
        lines: [`${opts.name} (${opts.sku}) is now out of stock: 0 units left.`],
        action: { label: 'Open the product', path: `/products/${opts.productId}` },
      }),
    );
  }
}

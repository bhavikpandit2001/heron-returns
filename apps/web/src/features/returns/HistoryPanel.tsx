import type { HistoryEntryDto } from '@heron/shared';
import { Paper, Skeleton, Text, Timeline } from '@mantine/core';
import { formatDate, formatDateTime, STATE_LABELS } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { useGetReturnHistoryQuery } from './returnsApi';

type Changes = Record<string, unknown>;

const FIELD_LABELS: Record<string, string> = {
  customer_id: 'linked customer',
  order_number: 'order number',
  customer_name: 'customer name',
  delivery_date: 'delivery date',
  reason: 'reason',
  category: 'category',
  total_minor: 'total',
  currency: 'currency',
  notes: 'notes',
};

const stateTo = (c: Changes) => (c.state as { to?: keyof typeof STATE_LABELS } | undefined)?.to;

/** One plain sentence per entry. */
function describe(e: HistoryEntryDto): { title: string; detail?: string } {
  const c = (e.changes ?? {}) as Changes;
  switch (e.action) {
    case 'created':
      return { title: 'Return form uploaded', detail: String(c.document ?? '') };
    case 'extracted':
      return { title: 'Form read automatically' };
    case 'updated':
      return {
        title: 'Details corrected',
        detail: Object.keys(c)
          .map((k) => FIELD_LABELS[k] ?? k)
          .join(', '),
      };
    case 'items_updated':
      return { title: 'Items changed' };
    case 'submitted': {
      const to = stateTo(c);
      const rule = c.rule ? ` by the rule “${String(c.rule)}”` : '';
      if (to === 'approved')
        return { title: 'Submitted · approved automatically (no rule matched)' };
      if (to === 'rejected') return { title: `Submitted · rejected${rule}` };
      return {
        title: `Submitted for approval`,
        detail: `Needs ${String(c.approvalsRequired)} approval${c.approvalsRequired === 1 ? '' : 's'}${rule}. Day ${String(c.daysSinceDelivery)} since delivery.`,
      };
    }
    case 'approval_given':
      return {
        title: `Approved (${String(c.approvals)})`,
        detail: c.comment as string | undefined,
      };
    case 'approved':
      return {
        title: `Approved (${String(c.approvals)}) · fully approved`,
        detail: c.comment as string | undefined,
      };
    case 'put_on_hold':
      return { title: 'Put on hold', detail: c.comment as string };
    case 'rejected':
      return { title: 'Rejected', detail: c.reason as string };
    case 'approvers_reassigned': {
      const a = c.approvers as { to?: string[] } | undefined;
      return { title: 'Approvers reassigned', detail: a?.to?.join(', ') };
    }
    case 'received':
      return {
        title: 'Parcel received',
        detail: `Refund due by ${formatDate(String(c.refundDueDate))}`,
      };
    case 'inspected': {
      const items = (c.items ?? []) as { sku: string; quantity: number; resellable: number }[];
      return {
        title: 'Inspected',
        detail: items
          .map((i) => `${i.sku}: ${i.resellable} of ${i.quantity} resellable`)
          .join(' · '),
      };
    }
    case 'refunded':
      return { title: 'Refunded', detail: `Reference ${String(c.refundReference)}` };
    default: {
      const to = stateTo(c);
      return { title: to ? `Moved to ${STATE_LABELS[to]}` : e.action };
    }
  }
}

/** Refetched whenever the return changes (its edits and actions invalidate it). */
export function HistoryPanel({ returnId }: { returnId: number }) {
  const user = useCurrentUser();
  const { data, isLoading } = useGetReturnHistoryQuery(returnId);
  return (
    <Paper withBorder p="md" radius="md">
      <Text fw={600} mb="sm">
        History
      </Text>
      {isLoading && <Skeleton h={80} />}
      <Timeline bulletSize={14} lineWidth={2} active={-1}>
        {data?.items.map((e) => {
          const d = describe(e);
          return (
            <Timeline.Item key={e.id} title={<Text size="sm">{d.title}</Text>}>
              {d.detail && (
                <Text size="xs" c="dimmed" lineClamp={3}>
                  {d.detail}
                </Text>
              )}
              <Text size="xs" c="dimmed">
                {e.actor.name ?? 'API key'} · {formatDateTime(e.createdAt, user.timezone)}
              </Text>
            </Timeline.Item>
          );
        })}
      </Timeline>
    </Paper>
  );
}

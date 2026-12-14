import type { ReturnDto } from '@heron/shared';
import {
  Alert,
  Badge,
  Button,
  Group,
  List,
  Modal,
  MultiSelect,
  NumberInput,
  Paper,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../lib/errors';
import { formatDate, formatDateTime, PRIORITY_COLORS, PRIORITY_LABELS } from '../../lib/format';
import { useCurrentUser, usePermission } from '../../lib/usePermission';
import { useListUsersQuery } from '../users/usersApi';
import { useReturnActionMutation, type WorkflowAction } from './returnsApi';

function useAction(ret: ReturnDto) {
  const [run, state] = useReturnActionMutation();
  const act = async (action: WorkflowAction, body: object, done: string) => {
    try {
      await run({ id: ret.id, action, body: { version: ret.version, ...body } }).unwrap();
      notifications.show({ color: 'green', message: done });
      return true;
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err), autoClose: 8000 });
      return false;
    }
  };
  return { act, busy: state.isLoading };
}

/** A dialog asking for one piece of text: a comment, a reason or a reference. */
function TextActionModal({
  opened,
  onClose,
  title,
  label,
  description,
  required,
  confirm,
  color,
  multiline = true,
  onConfirm,
  busy,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  label: string;
  description?: string;
  required: boolean;
  confirm: string;
  color?: string;
  multiline?: boolean;
  onConfirm: (text: string) => Promise<boolean>;
  busy: boolean;
}) {
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const missing = required && text.trim() === '';
  const Input = multiline ? Textarea : TextInput;
  return (
    <Modal opened={opened} onClose={onClose} title={title} centered>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched(true);
          if (missing) return;
          if (await onConfirm(text.trim())) {
            setText('');
            setTouched(false);
            onClose();
          }
        }}
      >
        <Stack>
          <Input
            label={label}
            description={description}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            error={touched && missing ? 'Required' : undefined}
            data-autofocus
            {...(multiline ? { autosize: true, minRows: 3 } : {})}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" color={color} loading={busy}>
              {confirm}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function ReassignModal({
  ret,
  opened,
  onClose,
}: {
  ret: ReturnDto;
  opened: boolean;
  onClose: () => void;
}) {
  const { act, busy } = useAction(ret);
  const { data } = useListUsersQuery({ pageSize: 100 }, { skip: !opened });
  const decided = new Set(ret.approval?.decisions.map((d) => d.user.id));
  const [ids, setIds] = useState<string[]>(() =>
    (ret.approval?.approvers ?? []).map((a) => String(a.id)),
  );
  const needed = (ret.approval?.required ?? 0) - (ret.approval?.approvalsGiven ?? 0);
  const options = (data?.items ?? [])
    .filter((u) => u.isActive && u.role !== 'warehouse' && u.id !== ret.submittedBy?.id)
    .map((u) => ({
      value: String(u.id),
      label: `${u.name} (${u.role === 'admin' ? 'Admin' : 'Agent'})${decided.has(u.id) ? ' · already decided' : ''}`,
    }));
  // The current approvers keep their names even before (or without) the user list.
  for (const a of ret.approval?.approvers ?? []) {
    if (!options.some((o) => o.value === String(a.id))) {
      options.push({ value: String(a.id), label: a.name });
    }
  }
  return (
    <Modal opened={opened} onClose={onClose} title="Reassign approvers" centered>
      <Stack>
        <Text size="sm">
          Choose who can approve this return from now on. It still needs {needed} more approval
          {needed === 1 ? '' : 's'}, each from a different person. Approvals already given still
          count.
        </Text>
        <MultiSelect
          label="Approvers"
          data={options}
          value={ids}
          onChange={setIds}
          searchable
          placeholder="Choose Agents or Admins"
          nothingFoundMessage="Nobody found"
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={ids.length === 0}
            onClick={async () => {
              if (await act('reassign', { userIds: ids.map(Number) }, 'Approvers reassigned')) {
                onClose();
              }
            }}
          >
            Reassign
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function InspectModal({
  ret,
  opened,
  onClose,
}: {
  ret: ReturnDto;
  opened: boolean;
  onClose: () => void;
}) {
  const { act, busy } = useAction(ret);
  const [counts, setCounts] = useState<Record<number, number>>(() =>
    Object.fromEntries(ret.items.map((i) => [i.id, i.quantity ?? 0])),
  );
  const restock = ret.items.reduce((sum, i) => sum + (counts[i.id] ?? 0), 0);
  return (
    <Modal opened={opened} onClose={onClose} title="Record inspection" size="lg" centered>
      <Stack>
        <Text size="sm">
          For each item, enter how many units can be sold again. Those units go back into stock
          straight away.
        </Text>
        <Table verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Item</Table.Th>
              <Table.Th ta="right">Returned</Table.Th>
              <Table.Th w={140}>Resellable</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {ret.items.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>
                  <Text size="sm" fw={500}>
                    {i.product?.sku ?? i.sku}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {i.product?.name ?? i.description}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">{i.quantity}</Table.Td>
                <Table.Td>
                  <NumberInput
                    aria-label={`Resellable units of ${i.product?.sku ?? i.sku}`}
                    min={0}
                    max={i.quantity ?? 0}
                    allowDecimal={false}
                    allowNegative={false}
                    clampBehavior="strict"
                    value={counts[i.id] ?? 0}
                    onChange={(v) => setCounts({ ...counts, [i.id]: Number(v) || 0 })}
                  />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Group justify="space-between">
          <Text size="sm" c="dimmed">
            {restock} unit{restock === 1 ? '' : 's'} back into stock
          </Text>
          <Group>
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button
              loading={busy}
              onClick={async () => {
                const ok = await act(
                  'inspect',
                  {
                    items: ret.items.map((i) => ({
                      id: i.id,
                      resellableQuantity: counts[i.id] ?? 0,
                    })),
                  },
                  'Inspection recorded',
                );
                if (ok) onClose();
              }}
            >
              Record inspection
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

const DECISION = {
  approve: { color: 'green', icon: '✓', label: 'Approved' },
  hold: { color: 'yellow', icon: '‖', label: 'Put on hold' },
  reject: { color: 'red', icon: '✕', label: 'Rejected' },
} as const;

function ApprovalCard({ ret }: { ret: ReturnDto }) {
  const user = useCurrentUser();
  const a = ret.approval;
  if (!a) return null;
  const pending = ret.state === 'pending_approval';
  const byUser = new Map(a.decisions.map((d) => [d.user.id, d]));
  return (
    <Paper withBorder p="md" radius="md">
      <Group justify="space-between" mb="xs">
        <Text fw={600}>Approval</Text>
        {a.priority && (
          <Badge color={PRIORITY_COLORS[a.priority]} variant="light">
            {PRIORITY_LABELS[a.priority]} priority
          </Badge>
        )}
      </Group>
      <Text size="sm">
        {a.rule ? (
          <>
            Decided by the rule <b>{a.rule.name}</b>
            {a.rule.id === null && ' (since deleted)'}.
          </>
        ) : (
          'No rule matched, so the return was approved automatically.'
        )}
        {a.round > 1 && ` Submission ${a.round}.`}
      </Text>
      {a.required > 0 && (
        <>
          <Text size="sm" mt="xs" c="dimmed">
            {a.approvalsGiven} of {a.required} approval{a.required === 1 ? '' : 's'}
            {pending ? ', each from a different person' : ''}
          </Text>
          {a.stuck && (
            <Alert color="orange" variant="light" mt="xs" p="xs">
              Not enough approvers are left to complete this. An Admin needs to reassign it.
            </Alert>
          )}
          <List spacing={6} mt="sm" size="sm" listStyleType="none">
            {a.approvers.map((p) => {
              const d = byUser.get(p.id);
              return (
                <List.Item
                  key={p.id}
                  icon={
                    <ThemeIcon
                      size={20}
                      radius="xl"
                      variant="light"
                      color={d ? DECISION[d.decision].color : 'gray'}
                    >
                      <Text size="xs">{d ? DECISION[d.decision].icon : '…'}</Text>
                    </ThemeIcon>
                  }
                >
                  {p.name}
                  {p.id === user.id && ' (you)'}
                  <Text span size="xs" c="dimmed">
                    {' · '}
                    {d
                      ? `${DECISION[d.decision].label} ${formatDateTime(d.at, user.timezone)}`
                      : pending
                        ? 'Waiting'
                        : 'Did not decide'}
                  </Text>
                  {d?.comment && (
                    <Text size="xs" fs="italic">
                      “{d.comment}”
                    </Text>
                  )}
                </List.Item>
              );
            })}
            {/* Decisions by people no longer on the list (reassigned) still count. */}
            {a.decisions
              .filter((d) => !a.approvers.some((p) => p.id === d.user.id))
              .map((d) => (
                <List.Item
                  key={`d${d.user.id}`}
                  icon={
                    <ThemeIcon
                      size={20}
                      radius="xl"
                      variant="light"
                      color={DECISION[d.decision].color}
                    >
                      <Text size="xs">{DECISION[d.decision].icon}</Text>
                    </ThemeIcon>
                  }
                >
                  {d.user.name}
                  <Text span size="xs" c="dimmed">
                    {' · '}
                    {DECISION[d.decision].label} {formatDateTime(d.at, user.timezone)}
                  </Text>
                </List.Item>
              ))}
          </List>
        </>
      )}
    </Paper>
  );
}

/** Status messages, the actions the viewer may take now, and the approval card. */
export function WorkflowPanel({ ret }: { ret: ReturnDto }) {
  const user = useCurrentUser();
  const { act, busy } = useAction(ret);
  const canSubmit = usePermission('returns:submit');
  const canReassign = usePermission('returns:reassign');
  const canReceive = usePermission('returns:receive');
  const canInspect = usePermission('returns:inspect');
  const canRefund = usePermission('returns:refund');
  const [dialog, setDialog] = useState<
    null | 'hold' | 'reject' | 'reassign' | 'inspect' | 'refund'
  >(null);
  const close = () => setDialog(null);
  const reading = ret.processingStatus === 'queued' || ret.processingStatus === 'processing';

  const actions: ReactNode[] = [];
  if ((ret.state === 'requested' || ret.state === 'on_hold') && canSubmit) {
    actions.push(
      <Button
        key="submit"
        loading={busy}
        disabled={reading}
        onClick={() => act('submit', {}, 'Submitted')}
      >
        {ret.state === 'on_hold' ? 'Submit again' : 'Submit for approval'}
      </Button>,
    );
  }
  if (ret.state === 'pending_approval' && ret.approval?.canAct) {
    actions.push(
      <Button
        key="approve"
        color="green"
        loading={busy}
        onClick={() => act('approve', {}, 'Approved')}
      >
        Approve
      </Button>,
      <Button key="hold" variant="default" onClick={() => setDialog('hold')}>
        Put on hold
      </Button>,
      <Button key="reject" variant="light" color="red" onClick={() => setDialog('reject')}>
        Reject
      </Button>,
    );
  }
  if (ret.state === 'pending_approval' && canReassign) {
    actions.push(
      <Button key="reassign" variant="subtle" onClick={() => setDialog('reassign')}>
        Reassign approvers
      </Button>,
    );
  }
  if (ret.state === 'approved' && canReceive) {
    actions.push(
      <Button key="receive" loading={busy} onClick={() => act('receive', {}, 'Parcel received')}>
        Mark parcel received
      </Button>,
    );
  }
  if (ret.state === 'received' && canInspect) {
    actions.push(
      <Button key="inspect" onClick={() => setDialog('inspect')}>
        Record inspection
      </Button>,
    );
  }
  if (ret.state === 'inspected' && canRefund) {
    actions.push(
      <Button key="refund" onClick={() => setDialog('refund')}>
        Record refund
      </Button>,
    );
  }

  const w = ret.returnWindow;
  const showWindow = w && (ret.state === 'requested' || ret.state === 'on_hold');
  const submittedBy =
    ret.submittedBy && ret.submittedAt
      ? `Submitted by ${ret.submittedBy.id === user.id ? 'you' : ret.submittedBy.name} · ${formatDateTime(ret.submittedAt, user.timezone)}`
      : null;

  return (
    <Stack gap="sm">
      {ret.state === 'on_hold' && (
        <Alert color="yellow" variant="light" title="On hold">
          <Text size="sm">“{ret.holdComment}”</Text>
          <Text size="xs" mt={4}>
            Fix the return, then submit it again: the rules are checked again.
          </Text>
        </Alert>
      )}
      {ret.state === 'rejected' && (
        <Alert color="red" variant="light" title="Rejected">
          <Text size="sm">{ret.rejectionReason}</Text>
        </Alert>
      )}
      {ret.state === 'pending_approval' &&
        !ret.approval?.canAct &&
        ret.submittedBy?.id === user.id && (
          <Alert color="blue" variant="light">
            You submitted this return, so someone else has to approve it.
          </Alert>
        )}
      {ret.state === 'approved' && (
        <Alert color="green" variant="light" title="Approved">
          The customer can now send the parcel.
          {ret.approvedAt && ` Approved ${formatDateTime(ret.approvedAt, user.timezone)}.`}
        </Alert>
      )}
      {(ret.state === 'received' || ret.state === 'inspected') && ret.refundDueDate && (
        <Alert
          color={ret.overdue ? 'red' : 'blue'}
          variant="light"
          title={ret.overdue ? 'Refund overdue' : 'Waiting for refund'}
        >
          Parcel received {ret.receivedAt && formatDateTime(ret.receivedAt, user.timezone)}. The
          refund {ret.overdue ? 'was' : 'is'} due by {formatDate(ret.refundDueDate)}.
          {ret.state === 'received' && ' The items still need inspecting.'}
        </Alert>
      )}
      {ret.state === 'refunded' && (
        <Alert color="teal" variant="light" title="Refunded">
          Reference <b>{ret.refundReference}</b>
          {ret.refundedAt && ` · ${formatDateTime(ret.refundedAt, user.timezone)}`}
        </Alert>
      )}
      {showWindow && (
        <Text size="sm" c={w.open ? 'dimmed' : 'red'}>
          {w.daysSinceDelivery < 0
            ? 'The delivery date is in the future: check it before submitting.'
            : w.open
              ? `Return window: day ${w.daysSinceDelivery} of ${w.days}. Last day ${formatDate(w.lastDay)} (customer's time).`
              : `The return window closed on ${formatDate(w.lastDay)}: this return can't be submitted.`}
        </Text>
      )}
      {actions.length > 0 && <Group gap="xs">{actions}</Group>}
      {submittedBy && (
        <Text size="xs" c="dimmed">
          {submittedBy}
        </Text>
      )}
      <ApprovalCard ret={ret} />

      <TextActionModal
        opened={dialog === 'hold'}
        onClose={close}
        title="Put on hold"
        label="What needs fixing?"
        description="The Agent who submitted it sees this and submits it again."
        required
        confirm="Put on hold"
        busy={busy}
        onConfirm={(comment) => act('hold', { comment }, 'Put on hold')}
      />
      <TextActionModal
        opened={dialog === 'reject'}
        onClose={close}
        title="Reject return"
        label="Reason"
        description="Rejecting is final."
        required
        confirm="Reject"
        color="red"
        busy={busy}
        onConfirm={(reason) => act('reject', { reason }, 'Rejected')}
      />
      <TextActionModal
        opened={dialog === 'refund'}
        onClose={close}
        title="Record refund"
        label="Refund reference"
        description="From your payment system. Refunded is final."
        required
        multiline={false}
        confirm="Record refund"
        busy={busy}
        onConfirm={(refundReference) => act('refund', { refundReference }, 'Refund recorded')}
      />
      {dialog === 'reassign' && <ReassignModal ret={ret} opened onClose={close} />}
      {dialog === 'inspect' && <InspectModal ret={ret} opened onClose={close} />}
    </Stack>
  );
}

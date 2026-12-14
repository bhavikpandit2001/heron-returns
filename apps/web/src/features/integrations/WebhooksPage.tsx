import {
  WEBHOOK_EVENTS,
  type WebhookDeliveryDto,
  type WebhookDeliveryStatus,
  type WebhookDto,
  type WebhookEvent,
  type WebhookSecretDto,
} from '@heron/shared';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Code,
  CopyButton,
  Drawer,
  Group,
  Modal,
  Paper,
  Skeleton,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { Fragment, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage, fieldErrors } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import {
  useCreateWebhookMutation,
  useDeleteWebhookMutation,
  useListDeliveriesQuery,
  useListWebhooksQuery,
  useRedeliverMutation,
  useReplaceWebhookSecretMutation,
  useTestWebhookMutation,
  useUpdateWebhookMutation,
} from './integrationsApi';

const EVENT_HELP: Record<WebhookEvent, string> = {
  'return.status_changed': 'A return moves to another state (submitted, approved, received…).',
  'return.refunded': 'A refund is recorded, with its reference.',
  'stock.changed': 'A product’s stock level changes (restock, shipment, adjustment).',
};

const STATUS_COLORS: Record<WebhookDeliveryStatus, string> = {
  pending: 'yellow',
  sending: 'blue',
  delivered: 'green',
  failed: 'red',
};

function WebhookFormModal({
  webhook,
  onClose,
  onSecret,
}: {
  webhook: WebhookDto | null;
  onClose: () => void;
  onSecret: (s: WebhookSecretDto) => void;
}) {
  const [create, createState] = useCreateWebhookMutation();
  const [update, updateState] = useUpdateWebhookMutation();
  const [url, setUrl] = useState(webhook?.url ?? '');
  const [description, setDescription] = useState(webhook?.description ?? '');
  const [events, setEvents] = useState<string[]>(webhook?.events ?? [...WEBHOOK_EVENTS]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = async () => {
    setErrors({});
    const body = {
      url: url.trim(),
      description: description.trim() || null,
      events: events as WebhookEvent[],
    };
    try {
      if (webhook) {
        await update({ id: webhook.id, patch: body }).unwrap();
        notifications.show({ color: 'green', message: 'Webhook saved' });
        onClose();
      } else {
        onSecret(await create(body).unwrap());
      }
    } catch (err) {
      const fields = fieldErrors(err);
      if (fields) setErrors(fields);
      else notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <Modal opened onClose={onClose} title={webhook ? 'Edit webhook' : 'Add webhook'} size="lg">
      <Stack>
        <TextInput
          label="Endpoint URL"
          placeholder="https://shop.example.com/heron-webhooks"
          value={url}
          onChange={(e) => setUrl(e.currentTarget.value)}
          error={errors.url}
          data-autofocus
        />
        <TextInput
          label="Description"
          placeholder="Online shop: stock and order pages"
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          error={errors.description}
        />
        <Checkbox.Group label="Events" value={events} onChange={setEvents} error={errors.events}>
          <Stack gap="xs" mt="xs">
            {WEBHOOK_EVENTS.map((e) => (
              <Checkbox key={e} value={e} label={<Code>{e}</Code>} description={EVENT_HELP[e]} />
            ))}
          </Stack>
        </Checkbox.Group>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={createState.isLoading || updateState.isLoading}>
            {webhook ? 'Save' : 'Add webhook'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const VERIFY_SNIPPET = `// Node.js: check a delivery is really from Heron
const crypto = require('node:crypto');
const signed = req.headers['x-heron-timestamp'] + '.' + rawBody;
const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(signed).digest('hex');
const ok = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers['x-heron-signature']));`;

function SecretModal({ value, onClose }: { value: WebhookSecretDto; onClose: () => void }) {
  return (
    <Modal opened onClose={onClose} title="Signing secret" size="lg">
      <Stack>
        <Alert color="orange" variant="light">
          Copy this secret into the receiving system now. It won't be shown again; you can replace
          it later if it's lost.
        </Alert>
        <Group gap="xs" wrap="nowrap">
          <Code block style={{ flex: 1, wordBreak: 'break-all' }}>
            {value.secret}
          </Code>
          <CopyButton value={value.secret}>
            {({ copied, copy }) => (
              <Button color={copied ? 'teal' : undefined} onClick={copy} w={90}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
          </CopyButton>
        </Group>
        <Text size="sm">
          Every delivery to <b>{value.webhook.url}</b> is signed with it. To check a delivery:
        </Text>
        <Code block>{VERIFY_SNIPPET}</Code>
        <Group justify="flex-end">
          <Button onClick={onClose}>I've copied it</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function DeliveriesDrawer({ webhook, onClose }: { webhook: WebhookDto; onClose: () => void }) {
  const user = useCurrentUser();
  // Deliveries happen in the background: refresh while the log is open.
  const { data, isLoading } = useListDeliveriesQuery(webhook.id, { pollingInterval: 3000 });
  const [redeliver] = useRedeliverMutation();
  const [open, setOpen] = useState<number | null>(null);

  const again = async (d: WebhookDeliveryDto) => {
    try {
      await redeliver({ deliveryId: d.id, webhookId: webhook.id }).unwrap();
      notifications.show({ color: 'green', message: 'Sending again' });
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <Drawer
      opened
      onClose={onClose}
      position="right"
      size="xl"
      title={`Deliveries to ${webhook.url}`}
    >
      <Text size="sm" c="dimmed" mb="sm">
        The 50 most recent. Failed deliveries are retried after 1 min, 5 min, 30 min, 2 h and 6 h.
      </Text>
      {isLoading && <Skeleton h={120} />}
      {data?.items.length === 0 && (
        <Text c="dimmed" ta="center" py="lg">
          Nothing sent yet. Use “Send test” to try the endpoint.
        </Text>
      )}
      {data && data.items.length > 0 && (
        <Table verticalSpacing="xs" fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Event</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Answer</Table.Th>
              <Table.Th>Created</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((d) => (
              <Fragment key={d.id}>
                <Table.Tr
                  style={{ cursor: 'pointer' }}
                  onClick={() => setOpen(open === d.id ? null : d.id)}
                >
                  <Table.Td>
                    <Code>{d.event}</Code>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={STATUS_COLORS[d.status]} variant="light">
                      {d.status}
                    </Badge>
                    <Text size="xs" c="dimmed">
                      {d.attempts} attempt{d.attempts === 1 ? '' : 's'}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {d.lastStatusCode ?? '—'}
                    {d.lastDurationMs !== null && (
                      <Text span size="xs" c="dimmed">
                        {' '}
                        · {d.lastDurationMs} ms
                      </Text>
                    )}
                    {d.lastError && (
                      <Text size="xs" c="red">
                        {d.lastError}
                      </Text>
                    )}
                    {d.nextAttemptAt && d.attempts > 0 && (
                      <Text size="xs" c="dimmed">
                        Next try {formatDateTime(d.nextAttemptAt, user.timezone)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{formatDateTime(d.createdAt, user.timezone)}</Table.Td>
                  <Table.Td>
                    {(d.status === 'failed' || d.status === 'delivered') && (
                      <Button
                        size="compact-xs"
                        variant="light"
                        onClick={(e) => {
                          e.stopPropagation();
                          void again(d);
                        }}
                      >
                        Send again
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
                {open === d.id && (
                  <Table.Tr>
                    <Table.Td colSpan={5}>
                      <Code block>{JSON.stringify(d.payload, null, 2)}</Code>
                    </Table.Td>
                  </Table.Tr>
                )}
              </Fragment>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Drawer>
  );
}

export function WebhooksPage() {
  const user = useCurrentUser();
  const { data, isLoading, error } = useListWebhooksQuery();
  const [update] = useUpdateWebhookMutation();
  const [remove, removeState] = useDeleteWebhookMutation();
  const [replaceSecret] = useReplaceWebhookSecretMutation();
  const [test] = useTestWebhookMutation();
  const [editing, setEditing] = useState<WebhookDto | 'new' | null>(null);
  const [secret, setSecret] = useState<WebhookSecretDto | null>(null);
  const [deleting, setDeleting] = useState<WebhookDto | null>(null);
  const [log, setLog] = useState<WebhookDto | null>(null);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      notifications.show({ color: 'green', message: done });
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <Stack>
      <PageHeader
        title="Webhooks"
        subtitle="Heron calls these addresses when returns or stock change, so other systems stay up to date."
        actions={
          <>
            <Anchor href="/api/docs" target="_blank" rel="noopener" size="sm">
              API documentation ↗
            </Anchor>
            <Button onClick={() => setEditing('new')}>Add webhook</Button>
          </>
        }
      />
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      {isLoading && <Skeleton h={120} />}
      {data?.items.length === 0 && (
        <Paper withBorder radius="md" p="xl">
          <Text c="dimmed" ta="center">
            No webhooks yet.
          </Text>
        </Paper>
      )}
      {data?.items.map((w) => (
        <Paper key={w.id} withBorder radius="md" p="md" style={{ opacity: w.enabled ? 1 : 0.6 }}>
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Stack gap={6} style={{ minWidth: 0 }}>
              <Text fw={600} style={{ wordBreak: 'break-all' }}>
                {w.url}
              </Text>
              {w.description && (
                <Text size="sm" c="dimmed">
                  {w.description}
                </Text>
              )}
              <Group gap={6}>
                {w.events.map((e) => (
                  <Badge key={e} variant="light" color="gray" tt="none">
                    {e}
                  </Badge>
                ))}
              </Group>
              <Text size="xs" c="dimmed">
                {w.lastDelivery ? (
                  <>
                    Last delivery:{' '}
                    <Text span c={STATUS_COLORS[w.lastDelivery.status]} fw={600} size="xs">
                      {w.lastDelivery.status}
                      {w.lastDelivery.statusCode ? ` (${w.lastDelivery.statusCode})` : ''}
                    </Text>{' '}
                    · {formatDateTime(w.lastDelivery.at, user.timezone)}
                  </>
                ) : (
                  'Nothing sent yet'
                )}
              </Text>
            </Stack>
            <Switch
              checked={w.enabled}
              label={w.enabled ? 'On' : 'Off'}
              onChange={(e) =>
                void act(
                  () => update({ id: w.id, patch: { enabled: e.currentTarget.checked } }).unwrap(),
                  e.currentTarget.checked ? 'Webhook on' : 'Webhook off',
                )
              }
            />
          </Group>
          <Group gap="xs" mt="sm">
            <Button
              size="xs"
              variant="light"
              disabled={!w.enabled}
              onClick={() => void act(() => test(w.id).unwrap(), 'Test delivery queued')}
            >
              Send test
            </Button>
            <Button size="xs" variant="default" onClick={() => setLog(w)}>
              Deliveries
            </Button>
            <Button size="xs" variant="default" onClick={() => setEditing(w)}>
              Edit
            </Button>
            <Button
              size="xs"
              variant="default"
              onClick={async () => {
                try {
                  setSecret(await replaceSecret(w.id).unwrap());
                } catch (err) {
                  notifications.show({ color: 'red', message: errorMessage(err) });
                }
              }}
            >
              New secret
            </Button>
            <Button size="xs" color="red" variant="subtle" onClick={() => setDeleting(w)}>
              Delete
            </Button>
          </Group>
        </Paper>
      ))}

      {editing && (
        <WebhookFormModal
          webhook={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSecret={(s) => {
            setEditing(null);
            setSecret(s);
          }}
        />
      )}
      {secret && <SecretModal value={secret} onClose={() => setSecret(null)} />}
      {log && <DeliveriesDrawer webhook={log} onClose={() => setLog(null)} />}
      <Modal opened={deleting !== null} onClose={() => setDeleting(null)} title="Delete webhook?">
        <Stack>
          <Text size="sm">
            Heron will stop calling <b style={{ wordBreak: 'break-all' }}>{deleting?.url}</b>, and
            its delivery log is deleted too.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={removeState.isLoading}
              onClick={async () => {
                await act(() => remove(deleting!.id).unwrap(), 'Webhook deleted');
                setDeleting(null);
              }}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

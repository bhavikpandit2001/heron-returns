import {
  DEFAULT_RATE_LIMIT,
  MAX_RATE_LIMIT,
  type ApiKeyCreatedDto,
  type ApiKeyDto,
  type ApiKeyScope,
} from '@heron/shared';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  CopyButton,
  Group,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage, fieldErrors } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import {
  useCreateApiKeyMutation,
  useListApiKeysQuery,
  useRevokeApiKeyMutation,
} from './integrationsApi';

export const SCOPE_LABELS: Record<ApiKeyScope, string> = {
  read: 'Read only',
  read_write: 'Read and write',
};

function NewKeyModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (k: ApiKeyCreatedDto) => void;
}) {
  const [create, { isLoading }] = useCreateApiKeyMutation();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<ApiKeyScope>('read');
  const [limit, setLimit] = useState<number | string>(DEFAULT_RATE_LIMIT);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = async () => {
    setErrors({});
    try {
      onCreated(await create({ name, scope, rateLimitPerMin: Number(limit) }).unwrap());
    } catch (err) {
      const fields = fieldErrors(err);
      if (fields) setErrors(fields);
      else notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <Modal opened onClose={onClose} title="New API key">
      <Stack>
        <TextInput
          label="Name"
          description="Which partner system uses it, e.g. Online shop."
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          error={errors.name}
          data-autofocus
        />
        <div>
          <Text size="sm" fw={500} mb={4}>
            Access
          </Text>
          <SegmentedControl
            fullWidth
            value={scope}
            onChange={(v) => setScope(v as ApiKeyScope)}
            data={[
              { value: 'read', label: SCOPE_LABELS.read },
              { value: 'read_write', label: SCOPE_LABELS.read_write },
            ]}
          />
          <Text size="xs" c="dimmed" mt={4}>
            {scope === 'read'
              ? 'Can list and read returns and stock levels.'
              : 'Can also create returns, record refunds and record shipments.'}
          </Text>
        </div>
        <NumberInput
          label="Requests per minute"
          description={`Past this, the API answers 429. 10 to ${MAX_RATE_LIMIT}.`}
          min={10}
          max={MAX_RATE_LIMIT}
          allowDecimal={false}
          value={limit}
          onChange={setLimit}
          error={errors.rateLimitPerMin}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={isLoading}>
            Create key
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CreatedKeyModal({ created, onClose }: { created: ApiKeyCreatedDto; onClose: () => void }) {
  const origin = window.location.origin;
  return (
    <Modal opened onClose={onClose} title={`API key "${created.name}" created`} size="lg">
      <Stack>
        <Alert color="orange" variant="light">
          Copy the key now and keep it somewhere safe. It won't be shown again: Heron only stores a
          fingerprint of it.
        </Alert>
        <Group gap="xs" wrap="nowrap">
          <Code block style={{ flex: 1, wordBreak: 'break-all' }} data-testid="new-api-key">
            {created.key}
          </Code>
          <CopyButton value={created.key}>
            {({ copied, copy }) => (
              <Button color={copied ? 'teal' : undefined} onClick={copy} w={90}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
          </CopyButton>
        </Group>
        <Text size="sm">Try it:</Text>
        <Code
          block
        >{`curl -H "Authorization: Bearer ${created.key}" \\\n  ${origin}/api/v1/returns?limit=5`}</Code>
        <Group justify="flex-end">
          <Button onClick={onClose}>I've copied it</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function ApiKeysPage() {
  const user = useCurrentUser();
  const { data, isLoading, error } = useListApiKeysQuery();
  const [revoke, revokeState] = useRevokeApiKeyMutation();
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<ApiKeyCreatedDto | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);

  return (
    <Stack>
      <PageHeader
        title="API keys"
        subtitle="For partner systems such as your online shop. Each key sees only this organisation."
        actions={
          <>
            <Anchor href="/api/docs" target="_blank" rel="noopener" size="sm">
              API documentation ↗
            </Anchor>
            <Button onClick={() => setAdding(true)}>New API key</Button>
          </>
        }
      />
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      <Paper withBorder radius="md">
        <Table.ScrollContainer minWidth={820}>
          <Table verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Key</Table.Th>
                <Table.Th>Access</Table.Th>
                <Table.Th ta="right">Limit</Table.Th>
                <Table.Th>Created</Table.Th>
                <Table.Th>Last used</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isLoading && (
                <Table.Tr>
                  <Table.Td colSpan={7}>
                    <Skeleton h={18} />
                  </Table.Td>
                </Table.Tr>
              )}
              {data?.items.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={7}>
                    <Text c="dimmed" ta="center" py="md">
                      No API keys yet.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {data?.items.map((k) => (
                <Table.Tr key={k.id} style={{ opacity: k.revokedAt ? 0.55 : 1 }}>
                  <Table.Td fw={500}>{k.name}</Table.Td>
                  <Table.Td ff="monospace" fz="sm">
                    {k.preview}
                  </Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={k.scope === 'read' ? 'gray' : 'blue'}>
                      {SCOPE_LABELS[k.scope]}
                    </Badge>
                  </Table.Td>
                  <Table.Td ta="right">{k.rateLimitPerMin}/min</Table.Td>
                  <Table.Td>
                    <Text size="sm">{formatDateTime(k.createdAt, user.timezone)}</Text>
                    <Text size="xs" c="dimmed">
                      by {k.createdBy.name}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {k.lastUsedAt ? (
                      formatDateTime(k.lastUsedAt, user.timezone)
                    ) : (
                      <Text span c="dimmed">
                        Never
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    {k.revokedAt ? (
                      <Badge
                        color="red"
                        variant="outline"
                        title={formatDateTime(k.revokedAt, user.timezone)}
                      >
                        Revoked
                      </Badge>
                    ) : (
                      <Button size="xs" color="red" variant="subtle" onClick={() => setRevoking(k)}>
                        Revoke
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Paper>

      {adding && (
        <NewKeyModal
          onClose={() => setAdding(false)}
          onCreated={(k) => {
            setAdding(false);
            setCreated(k);
          }}
        />
      )}
      {created && <CreatedKeyModal created={created} onClose={() => setCreated(null)} />}
      <Modal opened={revoking !== null} onClose={() => setRevoking(null)} title="Revoke this key?">
        <Stack>
          <Text size="sm">
            Requests with <b>{revoking?.name}</b> ({revoking?.preview}) will be refused at once.
            This can't be undone: the partner will need a new key.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={revokeState.isLoading}
              onClick={async () => {
                try {
                  await revoke(revoking!.id).unwrap();
                  notifications.show({ color: 'green', message: 'Key revoked' });
                  setRevoking(null);
                } catch (err) {
                  notifications.show({ color: 'red', message: errorMessage(err) });
                }
              }}
            >
              Revoke key
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

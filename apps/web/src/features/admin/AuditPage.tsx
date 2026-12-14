import {
  AUDIT_ENTITY_TYPES,
  type AuditEntityType,
  type AuditEntryDto,
  type AuditParams,
} from '@heron/shared';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  Group,
  Paper,
  Select,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { useAuditActorsQuery, useListAuditQuery } from './adminApi';

const ENTITY_LABELS: Record<AuditEntityType, string> = {
  return: 'Returns',
  approval_rule: 'Approval rules',
  api_key: 'API keys',
  stock_movement: 'Stock movements',
  customer: 'Customers (incl. addresses)',
  product: 'Products',
  user: 'Users',
  organisation: 'Organisation settings',
  webhook: 'Webhooks',
};

/** "approvals_required" or "approvalsRequired" → "Approvals required". */
const humanize = (s: string) => {
  const t = s
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Where an entity lives in the app, if it has a page. */
function entityHref(e: AuditEntryDto['entity']): string | null {
  if (e.label.endsWith('(deleted)')) return null;
  switch (e.type) {
    case 'return':
      return `/returns/${e.id}`;
    case 'product':
      return `/products/${e.id}`;
    case 'customer':
      return '/customers';
    case 'approval_rule':
      return '/rules';
    case 'api_key':
      return '/api-keys';
    case 'webhook':
      return '/webhooks';
    case 'user':
      return '/users';
    case 'organisation':
      return '/settings';
    default:
      return null;
  }
}

function show(value: unknown) {
  if (value === null || value === undefined || value === '') {
    return (
      <Text span c="dimmed" size="sm">
        empty
      </Text>
    );
  }
  const text =
    Array.isArray(value) && value.every((v) => typeof v !== 'object')
      ? value.join(', ')
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value);
  return (
    <Code style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
      {text.length > 300 ? `${text.slice(0, 300)}…` : text}
    </Code>
  );
}

function Changes({ changes }: { changes: AuditEntryDto['changes'] }) {
  const entries = Object.entries(changes ?? {});
  if (entries.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        —
      </Text>
    );
  }
  return (
    <Stack gap={4}>
      {entries.map(([field, c]) => {
        // Changes record either { from, to } or a plain value (e.g. the delivery id).
        const isDiff = c !== null && typeof c === 'object' && 'from' in c && 'to' in c;
        return (
          <Group key={field} gap={6} wrap="wrap" align="baseline">
            <Text size="sm" fw={500}>
              {humanize(field)}:
            </Text>
            {isDiff ? (
              <>
                {show(c.from)}
                <Text span c="dimmed" size="sm">
                  →
                </Text>
                {show(c.to)}
              </>
            ) : (
              show(c)
            )}
          </Group>
        );
      })}
    </Stack>
  );
}

/** One page of entries; the last page offers "Load more" with its cursor. */
function AuditChunk({
  params,
  last,
  onMore,
}: {
  params: AuditParams;
  last: boolean;
  onMore: (cursor: number) => void;
}) {
  const user = useCurrentUser();
  const { data, isLoading, isFetching, error } = useListAuditQuery(params);
  if (isLoading) {
    return (
      <Table.Tr>
        <Table.Td colSpan={5}>
          <Skeleton h={18} />
        </Table.Td>
      </Table.Tr>
    );
  }
  if (error) {
    return (
      <Table.Tr>
        <Table.Td colSpan={5}>
          <Alert color="red">{errorMessage(error)}</Alert>
        </Table.Td>
      </Table.Tr>
    );
  }
  return (
    <>
      {data?.items.map((e) => {
        const href = entityHref(e.entity);
        return (
          <Table.Tr key={e.id}>
            <Table.Td style={{ whiteSpace: 'nowrap' }}>
              <Text size="sm">{formatDateTime(e.at, user.timezone)}</Text>
            </Table.Td>
            <Table.Td>
              <Text size="sm">{e.actor.name}</Text>
              {e.actor.type !== 'user' && (
                <Badge
                  size="xs"
                  variant="light"
                  color={e.actor.type === 'api_key' ? 'blue' : 'gray'}
                >
                  {e.actor.type === 'api_key' ? 'Public API' : 'Automatic'}
                </Badge>
              )}
            </Table.Td>
            <Table.Td>
              {href ? (
                <Anchor component={Link} to={href} size="sm">
                  {e.entity.label}
                </Anchor>
              ) : (
                <Text size="sm">{e.entity.label}</Text>
              )}
            </Table.Td>
            <Table.Td>
              <Text size="sm" fw={500} style={{ whiteSpace: 'nowrap' }}>
                {humanize(e.action)}
              </Text>
            </Table.Td>
            <Table.Td>
              <Changes changes={e.changes} />
            </Table.Td>
          </Table.Tr>
        );
      })}
      {last && data?.nextCursor && (
        <Table.Tr>
          <Table.Td colSpan={5} ta="center">
            <Button variant="subtle" loading={isFetching} onClick={() => onMore(data.nextCursor!)}>
              Load older entries
            </Button>
          </Table.Td>
        </Table.Tr>
      )}
      {last && data && data.items.length === 0 && !params.cursor && (
        <Table.Tr>
          <Table.Td colSpan={5}>
            <Text c="dimmed" ta="center" py="md">
              No changes match these filters.
            </Text>
          </Table.Td>
        </Table.Tr>
      )}
    </>
  );
}

export function AuditPage() {
  const actors = useAuditActorsQuery();
  const [entityType, setEntityType] = useState<string | null>(null);
  const [actor, setActor] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cursors, setCursors] = useState<(number | undefined)[]>([undefined]);

  const filters: AuditParams = {
    ...(entityType ? { entityType: entityType as AuditEntityType } : {}),
    ...(actor ? { actor } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    limit: 50,
  };
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setCursors([undefined]);
    };
  const filtered = entityType || actor || from || to;

  return (
    <Stack>
      <PageHeader
        title="Audit history"
        subtitle="Who changed what, and when. Changes through the public API name the key."
      />
      <Paper withBorder radius="md" p="md">
        <Group align="flex-end" wrap="wrap">
          <Select
            label="What"
            placeholder="Everything"
            data={AUDIT_ENTITY_TYPES.map((t) => ({ value: t, label: ENTITY_LABELS[t] }))}
            value={entityType}
            onChange={reset(setEntityType)}
            clearable
            w={230}
          />
          <Select
            label="Changed by"
            placeholder="Anyone"
            data={actors.data?.items ?? []}
            value={actor}
            onChange={reset(setActor)}
            searchable
            clearable
            w={240}
          />
          <TextInput
            type="date"
            label="From"
            value={from}
            max={to || undefined}
            onChange={(e) => reset(setFrom)(e.currentTarget.value)}
          />
          <TextInput
            type="date"
            label="To"
            value={to}
            min={from || undefined}
            onChange={(e) => reset(setTo)(e.currentTarget.value)}
          />
          {filtered && (
            <Button
              variant="subtle"
              onClick={() => {
                setEntityType(null);
                setActor(null);
                setFrom('');
                setTo('');
                setCursors([undefined]);
              }}
            >
              Clear filters
            </Button>
          )}
        </Group>
      </Paper>
      <Paper withBorder radius="md">
        <Table.ScrollContainer minWidth={900}>
          <Table verticalSpacing="sm" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>When</Table.Th>
                <Table.Th>Who</Table.Th>
                <Table.Th>What</Table.Th>
                <Table.Th>Action</Table.Th>
                <Table.Th>Changes</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {cursors.map((cursor, i) => (
                <Fragment key={cursor ?? 'first'}>
                  <AuditChunk
                    params={{ ...filters, ...(cursor ? { cursor } : {}) }}
                    last={i === cursors.length - 1}
                    onMore={(next) => setCursors((c) => [...c, next])}
                  />
                </Fragment>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Paper>
    </Stack>
  );
}

import type { ExportDto, ReturnListParams } from '@heron/shared';
import {
  Alert,
  Badge,
  Button,
  Drawer,
  Group,
  Indicator,
  Paper,
  Progress,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { errorMessage } from '../../lib/errors';
import { formatDateTime, REASON_LABELS, STATE_LABELS } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { useCreateExportMutation, useListExportsQuery } from './adminApi';

const STATUS: Record<ExportDto['status'], { label: string; color: string }> = {
  queued: { label: 'Waiting', color: 'gray' },
  running: { label: 'Writing', color: 'blue' },
  done: { label: 'Ready', color: 'green' },
  failed: { label: 'Failed', color: 'red' },
};

function sizeLabel(bytes: number | null) {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "State: Received, Inspected · Reason: Damaged" for the filters an export used. */
function describeFilters(f: ExportDto['filters']) {
  const parts: string[] = [];
  const list = (v: string | undefined, labels: Record<string, string>) =>
    (v ?? '')
      .split(',')
      .filter(Boolean)
      .map((x) => labels[x] ?? x)
      .join(', ');
  if (f.state) parts.push(`State: ${list(f.state as string, STATE_LABELS)}`);
  if (f.reason) parts.push(`Reason: ${list(f.reason as string, REASON_LABELS)}`);
  if (f.search) parts.push(`Search: “${f.search}”`);
  if (f.awaitingMe) parts.push('Waiting for my approval');
  if (f.overdue === 'true') parts.push('Refund overdue');
  if (f.priority) parts.push(`Priority: ${f.priority}`);
  if (f.customerId) parts.push('One customer');
  if (f.approverId) parts.push('One approver');
  if (f.createdFrom || f.createdTo) {
    parts.push(`Uploaded ${f.createdFrom ?? '…'} to ${f.createdTo ?? '…'}`);
  }
  if (f.deliveredFrom || f.deliveredTo) {
    parts.push(`Delivered ${f.deliveredFrom ?? '…'} to ${f.deliveredTo ?? '…'}`);
  }
  return parts.length ? parts.join(' · ') : 'All returns';
}

function ExportCard({ e }: { e: ExportDto }) {
  const user = useCurrentUser();
  const s = STATUS[e.status];
  const pct =
    e.status === 'done'
      ? 100
      : e.totalRows
        ? Math.min(99, Math.round((e.rowsWritten / e.totalRows) * 100))
        : 0;
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm" fw={600} truncate>
            {e.fileName}
          </Text>
          <Badge color={s.color} variant="light">
            {s.label}
          </Badge>
        </Group>
        <Text size="xs" c="dimmed">
          {describeFilters(e.filters)}
        </Text>
        {(e.status === 'queued' || e.status === 'running') && (
          <>
            <Progress value={pct} animated striped />
            <Text size="xs" c="dimmed">
              {e.totalRows === null
                ? 'Starting…'
                : `${e.rowsWritten.toLocaleString()} of ${e.totalRows.toLocaleString()} returns`}
            </Text>
          </>
        )}
        {e.status === 'failed' && (
          <Text size="xs" c="red">
            {e.error}
          </Text>
        )}
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            {formatDateTime(e.createdAt, user.timezone)}
            {e.status === 'done' &&
              ` · ${e.rowsWritten.toLocaleString()} returns · ${sizeLabel(e.fileSize)}`}
          </Text>
          {e.status === 'done' && (
            <Button
              component="a"
              href={`/api/exports/${e.id}/download`}
              download={e.fileName}
              size="compact-sm"
            >
              Download
            </Button>
          )}
        </Group>
      </Stack>
    </Paper>
  );
}

/**
 * "Export CSV" for the list as filtered now, and the person's recent exports. A big export
 * takes a while: it's written in the background and downloaded when ready.
 */
export function ExportsControl({ filters }: { filters: ReturnListParams }) {
  const [opened, setOpened] = useState(false);
  const [create, { isLoading }] = useCreateExportMutation();
  const list = useListExportsQuery();
  const active = (list.data?.items ?? []).some(
    (e) => e.status === 'queued' || e.status === 'running',
  );
  // Refresh progress while something is being written.
  useListExportsQuery(undefined, { pollingInterval: active ? 1500 : 0, skip: !active });

  const start = async () => {
    const {
      page: _page,
      pageSize: _size,
      ...rest
    } = filters as ReturnListParams & {
      page?: unknown;
      pageSize?: unknown;
    };
    try {
      await create(rest).unwrap();
      setOpened(true);
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <>
      <Button variant="default" onClick={start} loading={isLoading}>
        Export CSV
      </Button>
      <Indicator disabled={!active} processing color="blue" size={9}>
        <Button variant="subtle" onClick={() => setOpened(true)}>
          My exports
        </Button>
      </Indicator>
      <Drawer
        opened={opened}
        onClose={() => setOpened(false)}
        position="right"
        title="My exports"
        size="md"
      >
        <Stack>
          <Text size="sm" c="dimmed">
            Each export contains the return list as filtered and sorted when you asked for it. Large
            exports take a while; you can leave this page meanwhile.
          </Text>
          {list.error && <Alert color="red">{errorMessage(list.error)}</Alert>}
          {list.data?.items.length === 0 && (
            <Text c="dimmed" ta="center" py="lg">
              No exports yet.
            </Text>
          )}
          {list.data?.items.map((e) => (
            <ExportCard key={e.id} e={e} />
          ))}
        </Stack>
      </Drawer>
    </>
  );
}

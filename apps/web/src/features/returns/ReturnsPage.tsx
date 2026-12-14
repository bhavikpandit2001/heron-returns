import type { ReturnSort } from '@heron/shared';
import {
  Alert,
  Badge,
  Group,
  Paper,
  SegmentedControl,
  Skeleton,
  Stack,
  Table,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pager } from '../../components/ListControls';
import { PageHeader } from '../../components/PageHeader';
import { ExportsControl } from '../admin/ExportsControl';
import { errorMessage } from '../../lib/errors';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  REASON_LABELS,
} from '../../lib/format';
import { useSocketConnected } from '../../lib/socket';
import { useCurrentUser, usePermission } from '../../lib/usePermission';
import { ProcessingBadge, StateBadge } from './badges';
import { ReturnFilters, useReturnFilters, type ReturnFiltersState } from './ReturnFilters';
import { useListReturnsQuery } from './returnsApi';
import { UploadDropzone } from './UploadDropzone';

const PAGE_SIZE = 25;
const COLUMNS = 11;

/** A column header that sorts the list: first click largest/newest first, then flips. */
function SortHeader({
  f,
  column,
  children,
  align,
}: {
  f: ReturnFiltersState;
  column: 'created' | 'value' | 'delivered' | 'due';
  children: ReactNode;
  align?: 'right';
}) {
  const active = f.sort.replace('-', '') === column;
  const desc = f.sort.startsWith('-');
  const next: ReturnSort = active && desc ? column : `-${column}`;
  return (
    <Table.Th ta={align} aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'}>
      <UnstyledButton
        onClick={() => f.set({ sort: next === '-created' ? null : next })}
        fw={active ? 700 : 600}
        fz="sm"
      >
        {children}{' '}
        {active ? (
          desc ? (
            '↓'
          ) : (
            '↑'
          )
        ) : (
          <Text span c="dimmed">
            ↕
          </Text>
        )}
      </UnstyledButton>
    </Table.Th>
  );
}

const dash = (
  <Text span c="dimmed">
    —
  </Text>
);

export function ReturnsPage() {
  const user = useCurrentUser();
  const canCreate = usePermission('returns:create');
  const canApprove = usePermission('returns:approve');
  const canExport = usePermission('exports:create');
  const navigate = useNavigate();
  const live = useSocketConnected();
  const f = useReturnFilters();
  const awaitingMe = f.get('awaitingMe') === 'true';

  const { data, isLoading, isFetching, error } = useListReturnsQuery(
    { ...f.query, page: f.page, pageSize: PAGE_SIZE },
    // Live updates refresh the list; poll only while they're not connected.
    { pollingInterval: live ? 0 : 15_000, skipPollingIfUnfocused: true },
  );

  return (
    <Stack>
      <PageHeader
        title="Returns"
        actions={
          <>
            {canExport && <ExportsControl filters={f.query} />}
            <Tooltip
              label={
                live
                  ? 'Changes by other people appear here as they happen'
                  : 'Reconnecting… the list refreshes every 15 seconds meanwhile'
              }
            >
              <Badge color={live ? 'green' : 'gray'} variant="dot">
                {live ? 'Live' : 'Offline'}
              </Badge>
            </Tooltip>
          </>
        }
      />
      {canCreate && <UploadDropzone />}
      {canApprove && (
        <SegmentedControl
          w="fit-content"
          value={awaitingMe ? 'mine' : 'all'}
          onChange={(v) => f.set({ awaitingMe: v === 'mine' ? 'true' : null })}
          data={[
            { value: 'all', label: 'All returns' },
            { value: 'mine', label: 'Waiting for my approval' },
          ]}
        />
      )}
      <ReturnFilters f={f} />
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      <Paper withBorder radius="md" style={{ opacity: isFetching && !isLoading ? 0.7 : 1 }}>
        <Table.ScrollContainer minWidth={1100}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Return</Table.Th>
                <Table.Th>Order</Table.Th>
                <Table.Th>Customer</Table.Th>
                <Table.Th>Reason</Table.Th>
                <SortHeader f={f} column="value" align="right">
                  Value
                </SortHeader>
                <Table.Th>State</Table.Th>
                <Table.Th>Priority</Table.Th>
                <SortHeader f={f} column="delivered">
                  Delivered
                </SortHeader>
                <SortHeader f={f} column="due">
                  Refund due
                </SortHeader>
                <Table.Th>Form</Table.Th>
                <SortHeader f={f} column="created">
                  Uploaded
                </SortHeader>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isLoading &&
                Array.from({ length: 4 }, (_, i) => (
                  <Table.Tr key={i}>
                    <Table.Td colSpan={COLUMNS}>
                      <Skeleton h={18} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              {data?.items.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={COLUMNS}>
                    <Text c="dimmed" ta="center" py="md">
                      {f.filtered
                        ? 'No returns match these filters.'
                        : awaitingMe
                          ? 'Nothing is waiting for your approval.'
                          : 'No returns yet.'}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {data?.items.map((r) => (
                <Table.Tr
                  key={r.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/returns/${r.id}`)}
                >
                  <Table.Td ff="monospace">#{r.id}</Table.Td>
                  <Table.Td>{r.orderNumber ?? dash}</Table.Td>
                  <Table.Td>{r.customer?.name ?? r.customerName ?? dash}</Table.Td>
                  <Table.Td>{r.reason ? REASON_LABELS[r.reason] : dash}</Table.Td>
                  <Table.Td ta="right">{formatMoney(r.totalMinor, r.currency)}</Table.Td>
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      <StateBadge state={r.state} />
                      {r.overdue && (
                        <Badge color="red" variant="filled" size="sm">
                          Overdue
                        </Badge>
                      )}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    {r.priority ? (
                      <Badge color={PRIORITY_COLORS[r.priority]} variant="light" size="sm">
                        {PRIORITY_LABELS[r.priority]}
                      </Badge>
                    ) : (
                      dash
                    )}
                  </Table.Td>
                  <Table.Td>{r.deliveryDate ? formatDate(r.deliveryDate) : dash}</Table.Td>
                  <Table.Td
                    c={r.overdue ? 'red' : r.state === 'refunded' ? 'dimmed' : undefined}
                    fw={r.overdue ? 600 : undefined}
                  >
                    {r.refundDueDate ? formatDate(r.refundDueDate) : dash}
                  </Table.Td>
                  <Table.Td>
                    <ProcessingBadge status={r.processingStatus} />
                  </Table.Td>
                  <Table.Td>{formatDateTime(r.createdAt, user.timezone)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {data && (
          <Pager
            page={f.page}
            pageSize={PAGE_SIZE}
            total={data.total}
            onChange={(page) => f.set({ page: page > 1 ? String(page) : null })}
          />
        )}
      </Paper>
    </Stack>
  );
}

import { RETURN_STATES, type ReturnState } from '@heron/shared';
import {
  Alert,
  Badge,
  Group,
  Paper,
  SegmentedControl,
  Select,
  Skeleton,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pager, SearchBox } from '../../components/ListControls';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage } from '../../lib/errors';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  PRIORITY_COLORS,
  PRIORITY_LABELS,
  REASON_LABELS,
  STATE_LABELS,
} from '../../lib/format';
import { useCurrentUser, usePermission } from '../../lib/usePermission';
import { ProcessingBadge, StateBadge } from './badges';
import { useListReturnsQuery } from './returnsApi';
import { UploadDropzone } from './UploadDropzone';

const PAGE_SIZE = 25;

export function ReturnsPage() {
  const user = useCurrentUser();
  const canCreate = usePermission('returns:create');
  const canApprove = usePermission('returns:approve');
  const [view, setView] = useState<'all' | 'mine'>('all');
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);
  const [state, setState] = useState<ReturnState | null>(null);
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useListReturnsQuery(
    {
      search: debounced || undefined,
      state: view === 'mine' ? undefined : (state ?? undefined),
      awaitingMe: view === 'mine' ? 'true' : undefined,
      page,
      pageSize: PAGE_SIZE,
    },
    // Keep processing badges current without a manual refresh (live updates arrive in Phase 4).
    { pollingInterval: 10_000, skipPollingIfUnfocused: true },
  );

  return (
    <Stack>
      <PageHeader
        title="Returns"
        actions={
          <>
            <SearchBox
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="Search order number or customer"
            />
            <Select
              placeholder="All states"
              aria-label="Filter by state"
              clearable
              w={180}
              value={state}
              onChange={(v) => {
                setState(v as ReturnState | null);
                setPage(1);
              }}
              data={RETURN_STATES.map((s) => ({ value: s, label: STATE_LABELS[s] }))}
            />
          </>
        }
      />
      {canCreate && <UploadDropzone />}
      {canApprove && (
        <SegmentedControl
          w="fit-content"
          value={view}
          onChange={(v) => {
            setView(v as 'all' | 'mine');
            setPage(1);
          }}
          data={[
            { value: 'all', label: 'All returns' },
            { value: 'mine', label: 'Waiting for my approval' },
          ]}
        />
      )}
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      <Paper withBorder radius="md">
        <Table.ScrollContainer minWidth={800}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Return</Table.Th>
                <Table.Th>Order</Table.Th>
                <Table.Th>Customer</Table.Th>
                <Table.Th>Reason</Table.Th>
                <Table.Th ta="right">Value</Table.Th>
                <Table.Th>State</Table.Th>
                <Table.Th>Priority</Table.Th>
                <Table.Th>Form</Table.Th>
                <Table.Th>Uploaded</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isLoading &&
                Array.from({ length: 4 }, (_, i) => (
                  <Table.Tr key={i}>
                    <Table.Td colSpan={9}>
                      <Skeleton h={18} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              {data?.items.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={9}>
                    <Text c="dimmed" ta="center" py="md">
                      {view === 'mine'
                        ? 'Nothing is waiting for your approval.'
                        : debounced || state
                          ? 'No returns match.'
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
                  <Table.Td>
                    {r.orderNumber ?? (
                      <Text span c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {r.customer?.name ?? r.customerName ?? (
                      <Text span c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{r.reason ? REASON_LABELS[r.reason] : '—'}</Table.Td>
                  <Table.Td ta="right">{formatMoney(r.totalMinor, r.currency)}</Table.Td>
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      <StateBadge state={r.state} />
                      {r.overdue && (
                        <Badge
                          color="red"
                          variant="filled"
                          size="sm"
                          title={`Refund was due ${formatDate(r.refundDueDate)}`}
                        >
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
                      <Text span c="dimmed">
                        —
                      </Text>
                    )}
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
        {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />}
      </Paper>
    </Stack>
  );
}

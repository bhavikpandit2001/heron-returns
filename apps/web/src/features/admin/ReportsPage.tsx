import {
  PRODUCT_CATEGORIES,
  RETURN_REASONS,
  type MoneyTotal,
  type ReportsDto,
} from '@heron/shared';
import { BarChart } from '@mantine/charts';
import {
  Alert,
  Anchor,
  Badge,
  Group,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage } from '../../lib/errors';
import { CATEGORY_LABELS, formatDate, formatMoney, REASON_LABELS } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { StateBadge } from '../returns/badges';
import { useGetReportsQuery } from './adminApi';

const REASON_COLORS: Record<string, string> = {
  damaged: 'red.6',
  wrong_item: 'orange.6',
  not_as_described: 'yellow.6',
  changed_mind: 'blue.6',
  other: 'gray.6',
  unknown: 'gray.4',
};
const reasonLabel = (r: string) =>
  r === 'unknown' ? 'Not read yet' : (REASON_LABELS[r as keyof typeof REASON_LABELS] ?? r);
const categoryLabel = (c: string) =>
  c === 'unknown' ? 'Unknown' : (CATEGORY_LABELS[c as keyof typeof CATEGORY_LABELS] ?? c);

const monthLabel = (month: string) =>
  new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

/** Today's date in a timezone, "2026-12-15". */
const todayIn = (timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

/** The first day of the month `months` months before `date`'s month. */
function monthsBack(date: string, months: number) {
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

const PRESETS = {
  '3m': (today: string) => monthsBack(today, 2),
  '12m': (today: string) => monthsBack(today, 11),
  year: (today: string) => `${today.slice(0, 4)}-01-01`,
};

const money = (totals: MoneyTotal[]) =>
  totals.length === 0 ? '—' : totals.map((t) => formatMoney(t.totalMinor, t.currency)).join(' + ');

function Section({
  title,
  children,
  note,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Paper withBorder radius="md" p="lg">
      <Stack gap="md">
        <div>
          <Title order={4}>{title}</Title>
          {note && (
            <Text size="sm" c="dimmed">
              {note}
            </Text>
          )}
        </div>
        {children}
      </Stack>
    </Paper>
  );
}

function ByReason({ r }: { r: ReportsDto }) {
  const reasons = [...RETURN_REASONS, 'unknown'].filter((x) =>
    r.byReason.some((b) => b.reason === x),
  );
  const chart = r.months.map((m) => {
    const row: Record<string, string | number> = { month: monthLabel(m) };
    for (const reason of reasons) {
      row[reason] = r.byReason.find((b) => b.month === m && b.reason === reason)?.count ?? 0;
    }
    return row;
  });
  return (
    <Section
      title="Returns by reason"
      note="Returns uploaded in each month, and their total value."
    >
      {r.byReason.length === 0 ? (
        <Text c="dimmed">No returns in this period.</Text>
      ) : (
        <>
          <BarChart
            h={260}
            data={chart}
            dataKey="month"
            type="stacked"
            withLegend
            legendProps={{ verticalAlign: 'bottom' }}
            series={reasons.map((x) => ({
              name: x,
              label: reasonLabel(x),
              color: REASON_COLORS[x]!,
            }))}
          />
          <Table striped verticalSpacing="xs" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Month</Table.Th>
                <Table.Th>Reason</Table.Th>
                <Table.Th ta="right">Returns</Table.Th>
                <Table.Th ta="right">Total value</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {r.byReason.map((b) => (
                <Table.Tr key={`${b.month}-${b.reason}`}>
                  <Table.Td>{monthLabel(b.month)}</Table.Td>
                  <Table.Td>{reasonLabel(b.reason)}</Table.Td>
                  <Table.Td ta="right">{b.count}</Table.Td>
                  <Table.Td ta="right">{money(b.totals)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
    </Section>
  );
}

function Inspected({ r }: { r: ReportsDto }) {
  const chart = r.months.map((m) => {
    const rows = r.inspected.filter((i) => i.month === m);
    return {
      month: monthLabel(m),
      resellable: rows.reduce((n, i) => n + i.resellable, 0),
      notResellable: rows.reduce((n, i) => n + i.notResellable, 0),
    };
  });
  const order = [...PRODUCT_CATEGORIES, 'unknown'];
  return (
    <Section
      title="Units inspected"
      note="Units inspected each month, by product category: back into stock, or not resellable."
    >
      {r.inspected.length === 0 ? (
        <Text c="dimmed">Nothing inspected in this period.</Text>
      ) : (
        <>
          <BarChart
            h={240}
            data={chart}
            dataKey="month"
            type="stacked"
            withLegend
            legendProps={{ verticalAlign: 'bottom' }}
            series={[
              { name: 'resellable', label: 'Resellable', color: 'teal.6' },
              { name: 'notResellable', label: 'Not resellable', color: 'red.5' },
            ]}
          />
          <Table striped verticalSpacing="xs" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Month</Table.Th>
                <Table.Th>Category</Table.Th>
                <Table.Th ta="right">Resellable</Table.Th>
                <Table.Th ta="right">Not resellable</Table.Th>
                <Table.Th ta="right">Resellable share</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {[...r.inspected]
                .sort(
                  (a, b) =>
                    a.month.localeCompare(b.month) ||
                    order.indexOf(a.category) - order.indexOf(b.category),
                )
                .map((i) => {
                  const total = i.resellable + i.notResellable;
                  return (
                    <Table.Tr key={`${i.month}-${i.category}`}>
                      <Table.Td>{monthLabel(i.month)}</Table.Td>
                      <Table.Td>{categoryLabel(i.category)}</Table.Td>
                      <Table.Td ta="right">{i.resellable}</Table.Td>
                      <Table.Td ta="right">{i.notResellable}</Table.Td>
                      <Table.Td ta="right">
                        {total ? `${Math.round((i.resellable / total) * 100)}%` : '—'}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
            </Table.Tbody>
          </Table>
        </>
      )}
    </Section>
  );
}

function RefundTime({ r }: { r: ReportsDto }) {
  const t = r.refundTime;
  const days = (n: number | null) => (n === null ? '—' : `${n} day${n === 1 ? '' : 's'}`);
  return (
    <Section
      title="Time from approval to refund"
      note="For returns refunded in this period, by the month of the refund."
    >
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <Paper withBorder radius="md" p="md">
          <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
            Average
          </Text>
          <Text fz={28} fw={700}>
            {days(t.averageDays)}
          </Text>
          <Text size="sm" c="dimmed">
            over {t.count} refunded return{t.count === 1 ? '' : 's'}
          </Text>
        </Paper>
      </SimpleGrid>
      {t.count > 0 && (
        <BarChart
          h={200}
          data={t.byMonth.map((m) => ({
            month: monthLabel(m.month),
            averageDays: m.averageDays ?? 0,
          }))}
          dataKey="month"
          valueFormatter={(v) => `${v} days`}
          series={[{ name: 'averageDays', label: 'Average days', color: 'indigo.6' }]}
        />
      )}
    </Section>
  );
}

function Overdue({ r }: { r: ReportsDto }) {
  const o = r.overdue;
  return (
    <Section
      title={`Overdue for refund now (${o.count})`}
      note="Received or inspected, not refunded, past the refund due date. Not limited to the period above."
    >
      {o.count === 0 ? (
        <Text c="dimmed">No returns are overdue.</Text>
      ) : (
        <Table striped verticalSpacing="xs" fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Return</Table.Th>
              <Table.Th>Customer</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th>Due</Table.Th>
              <Table.Th ta="right">Overdue by</Table.Th>
              <Table.Th ta="right">Value</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {o.items.map((x) => (
              <Table.Tr key={x.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/returns/${x.id}`} size="sm">
                    #{x.id} {x.orderNumber}
                  </Anchor>
                </Table.Td>
                <Table.Td>{x.customerName ?? '—'}</Table.Td>
                <Table.Td>
                  <StateBadge state={x.state} />
                </Table.Td>
                <Table.Td>{formatDate(x.refundDueDate)}</Table.Td>
                <Table.Td ta="right">
                  <Badge color="red" variant="light">
                    {x.daysOverdue} day{x.daysOverdue === 1 ? '' : 's'}
                  </Badge>
                </Table.Td>
                <Table.Td ta="right">{formatMoney(x.totalMinor, x.currency)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {o.count > o.items.length && (
        <Anchor component={Link} to="/returns?overdue=true&sort=due" size="sm">
          See all {o.count} in the return list
        </Anchor>
      )}
    </Section>
  );
}

export function ReportsPage() {
  const user = useCurrentUser();
  const timezone = user.organisation.timezone;
  const today = useMemo(() => todayIn(timezone), [timezone]);
  const [preset, setPreset] = useState<keyof typeof PRESETS | 'custom'>('12m');
  const [from, setFrom] = useState(() => PRESETS['12m'](today));
  const [to, setTo] = useState(today);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const { data, isFetching, error } = useGetReportsQuery({ from, to }, { skip: !valid });

  return (
    <Stack>
      <PageHeader
        title="Reports"
        subtitle={`Grouped by month in the organisation's timezone (${timezone}).`}
      />
      <Paper withBorder radius="md" p="md">
        <Group align="flex-end" wrap="wrap">
          <SegmentedControl
            value={preset}
            onChange={(v) => {
              const p = v as typeof preset;
              setPreset(p);
              if (p !== 'custom') {
                setFrom(PRESETS[p](today));
                setTo(today);
              }
            }}
            data={[
              { value: '3m', label: 'Last 3 months' },
              { value: '12m', label: 'Last 12 months' },
              { value: 'year', label: 'This year' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
          <TextInput
            type="date"
            label="From"
            value={from}
            max={to}
            onChange={(e) => {
              setPreset('custom');
              setFrom(e.currentTarget.value);
            }}
          />
          <TextInput
            type="date"
            label="To"
            value={to}
            min={from}
            onChange={(e) => {
              setPreset('custom');
              setTo(e.currentTarget.value);
            }}
          />
          {isFetching && (
            <Text size="sm" c="dimmed">
              Updating…
            </Text>
          )}
        </Group>
      </Paper>
      {!valid && <Alert color="yellow">Choose a start date on or before the end date.</Alert>}
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      {!data && !error && valid && <Skeleton h={400} />}
      {data && (
        <>
          <ByReason r={data} />
          <Inspected r={data} />
          <RefundTime r={data} />
          <Overdue r={data} />
        </>
      )}
    </Stack>
  );
}

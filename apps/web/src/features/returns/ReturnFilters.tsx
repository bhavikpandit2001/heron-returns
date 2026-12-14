import {
  PRIORITIES,
  RETURN_REASONS,
  RETURN_STATES,
  type ReturnListParams,
  type ReturnSort,
} from '@heron/shared';
import {
  Button,
  Checkbox,
  Collapse,
  Group,
  MultiSelect,
  Select,
  Stack,
  TextInput,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SearchBox } from '../../components/ListControls';
import { PRIORITY_LABELS, REASON_LABELS, STATE_LABELS } from '../../lib/format';
import { usePermission } from '../../lib/usePermission';
import { useListCustomersQuery } from '../customers/customersApi';
import { useListApproversQuery } from './returnsApi';

/** Every filter the list understands; the address bar holds them, so views can be shared. */
const KEYS = [
  'search',
  'state',
  'reason',
  'priority',
  'customerId',
  'approverId',
  'awaitingMe',
  'overdue',
  'createdFrom',
  'createdTo',
  'deliveredFrom',
  'deliveredTo',
  'sort',
  'page',
] as const;
type Key = (typeof KEYS)[number];

/** Filters other than the view switch, the sort and the page: what "Clear filters" resets. */
const FILTER_KEYS: Key[] = KEYS.filter((k) => !['awaitingMe', 'sort', 'page'].includes(k));

/** Filters behind "More filters". */
const MORE_KEYS: Key[] = [
  'priority',
  'customerId',
  'approverId',
  'createdFrom',
  'createdTo',
  'deliveredFrom',
  'deliveredTo',
];

export const DEFAULT_SORT: ReturnSort = '-created';

/** The list filters, read from and written to the query string. */
export function useReturnFilters() {
  const [params, setParams] = useSearchParams();
  const get = (k: Key) => params.get(k) ?? '';
  const list = (k: Key) => (params.get(k) ?? '').split(',').filter(Boolean);

  /** Sets some keys; anything but the page goes back to page 1. Empty values are removed. */
  const set = (changes: Partial<Record<Key, string | null>>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(changes)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!('page' in changes)) next.delete('page');
        return next;
      },
      { replace: true },
    );

  const query: ReturnListParams = {};
  for (const k of KEYS) {
    const v = params.get(k);
    if (v) (query as Record<string, string>)[k] = v;
  }

  return {
    query,
    get,
    list,
    set,
    sort: (params.get('sort') as ReturnSort | null) ?? DEFAULT_SORT,
    page: Math.max(1, Number(params.get('page')) || 1),
    filtered: FILTER_KEYS.some((k) => params.has(k)),
    clear: () => set(Object.fromEntries(FILTER_KEYS.map((k) => [k, null]))),
  };
}

export type ReturnFiltersState = ReturnType<typeof useReturnFilters>;

const dateInput = (
  label: string,
  value: string,
  onChange: (v: string | null) => void,
  min?: string,
) => (
  <TextInput
    type="date"
    label={label}
    value={value}
    min={min || undefined}
    onChange={(e) => onChange(e.currentTarget.value || null)}
    w={150}
  />
);

export function ReturnFilters({ f }: { f: ReturnFiltersState }) {
  const canSeeCustomers = usePermission('customers:manage');
  const awaitingMe = f.get('awaitingMe') === 'true';

  // The search box types freely; the address bar follows once typing pauses.
  const [search, setSearch] = useState(f.get('search'));
  const [debounced] = useDebouncedValue(search, 300);
  const current = f.get('search');
  useEffect(() => {
    if (debounced !== current) f.set({ search: debounced.trim() || null });
    // Only when the debounced text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerQuery] = useDebouncedValue(customerSearch, 250);
  const customers = useListCustomersQuery(
    { search: customerQuery || undefined, pageSize: 20 },
    { skip: !canSeeCustomers },
  );
  const customerOptions = useMemo(
    () => (customers.data?.items ?? []).map((c) => ({ value: String(c.id), label: c.name })),
    [customers.data],
  );
  const approvers = useListApproversQuery();
  const moreActive = MORE_KEYS.filter((k) => f.get(k)).length;
  const [moreOpen, setMoreOpen] = useState(moreActive > 0);

  return (
    <Stack gap="xs">
      <Group align="flex-end" gap="sm">
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Search order number or customer"
        />
        {!awaitingMe && (
          <MultiSelect
            label="State"
            placeholder={f.list('state').length ? undefined : 'Any'}
            data={RETURN_STATES.map((s) => ({ value: s, label: STATE_LABELS[s] }))}
            value={f.list('state')}
            onChange={(v) => f.set({ state: v.join(',') })}
            clearable
            w={220}
          />
        )}
        <MultiSelect
          label="Reason"
          placeholder={f.list('reason').length ? undefined : 'Any'}
          data={RETURN_REASONS.map((r) => ({ value: r, label: REASON_LABELS[r] }))}
          value={f.list('reason')}
          onChange={(v) => f.set({ reason: v.join(',') })}
          clearable
          w={220}
        />
        <Checkbox
          label="Refund overdue"
          checked={f.get('overdue') === 'true'}
          onChange={(e) => f.set({ overdue: e.currentTarget.checked ? 'true' : null })}
          mb={8}
        />
        <Button variant="default" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen}>
          {moreOpen ? 'Fewer filters' : 'More filters'}
          {moreActive > 0 && ` (${moreActive})`}
        </Button>
        {f.filtered && (
          <Button
            variant="subtle"
            onClick={() => {
              setSearch('');
              f.clear();
            }}
          >
            Clear filters
          </Button>
        )}
      </Group>
      <Collapse expanded={moreOpen}>
        <Group align="flex-end" gap="sm">
          <Select
            label="Priority"
            placeholder="Any"
            data={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))}
            value={f.get('priority') || null}
            onChange={(v) => f.set({ priority: v })}
            clearable
            w={120}
          />
          {canSeeCustomers && (
            <Select
              label="Customer"
              placeholder="Any"
              searchable
              clearable
              data={customerOptions}
              value={f.get('customerId') || null}
              onChange={(v) => f.set({ customerId: v })}
              onSearchChange={setCustomerSearch}
              nothingFoundMessage="No customers match"
              w={190}
            />
          )}
          {!awaitingMe && (
            <Select
              label="Approver"
              placeholder="Anyone"
              searchable
              clearable
              data={(approvers.data?.items ?? []).map((u) => ({
                value: String(u.id),
                label: u.name,
              }))}
              value={f.get('approverId') || null}
              onChange={(v) => f.set({ approverId: v })}
              w={170}
            />
          )}
          {dateInput('Uploaded from', f.get('createdFrom'), (v) => f.set({ createdFrom: v }))}
          {dateInput(
            'Uploaded to',
            f.get('createdTo'),
            (v) => f.set({ createdTo: v }),
            f.get('createdFrom'),
          )}
          {dateInput('Delivered from', f.get('deliveredFrom'), (v) => f.set({ deliveredFrom: v }))}
          {dateInput(
            'Delivered to',
            f.get('deliveredTo'),
            (v) => f.set({ deliveredTo: v }),
            f.get('deliveredFrom'),
          )}
        </Group>
      </Collapse>
    </Stack>
  );
}

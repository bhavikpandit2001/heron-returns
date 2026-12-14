import {
  PRODUCT_CATEGORIES,
  RETURN_REASONS,
  type ExtractionField,
  type ReturnDto,
  type ReturnUpdateInput,
} from '@heron/shared';
import {
  Alert,
  Anchor,
  Button,
  Grid,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { errorCode, errorMessage } from '../../lib/errors';
import {
  CATEGORY_LABELS,
  formatDateTime,
  fromMinor,
  REASON_LABELS,
  toMinor,
} from '../../lib/format';
import { useCurrentUser, usePermission } from '../../lib/usePermission';
import { useListCustomersQuery } from '../customers/customersApi';
import { ConfidenceBadge, ProcessingBadge, StateBadge } from './badges';
import { HistoryPanel } from './HistoryPanel';
import { ItemsEditor } from './ItemsEditor';
import { WorkflowPanel } from './WorkflowPanel';
import {
  returnsApi,
  useGetReturnQuery,
  useRetryExtractionMutation,
  useUpdateReturnMutation,
} from './returnsApi';

const EDITABLE_STATES = ['requested', 'on_hold'];

interface FormValues {
  orderNumber: string;
  customerName: string;
  deliveryDate: string;
  reason: string;
  category: string;
  total: string;
  currency: string;
  notes: string;
  customerId: string;
}

function toForm(r: ReturnDto): FormValues {
  return {
    orderNumber: r.orderNumber ?? '',
    customerName: r.customerName ?? '',
    deliveryDate: r.deliveryDate ?? '',
    reason: r.reason ?? '',
    category: r.category ?? '',
    total: fromMinor(r.totalMinor),
    currency: r.currency ?? '',
    notes: r.notes ?? '',
    customerId: r.customer ? String(r.customer.id) : '',
  };
}

/** The current value in the same shape the extractor stored, to tell if someone changed it. */
function currentValue(r: ReturnDto, field: ExtractionField): string | number | null {
  const map: Record<ExtractionField, string | number | null> = {
    orderNumber: r.orderNumber,
    customerName: r.customerName,
    deliveryDate: r.deliveryDate,
    reason: r.reason,
    category: r.category,
    total: r.totalMinor,
    notes: r.notes,
  };
  return map[field];
}

function Labelled({
  label,
  badge,
  children,
}: {
  label: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <Group gap={6} mb={4}>
        <Text size="sm" fw={500}>
          {label}
        </Text>
        {badge}
      </Group>
      {children}
    </div>
  );
}

function CustomerPicker({
  value,
  current,
  onChange,
  disabled,
}: {
  value: string;
  current: ReturnDto['customer'];
  onChange: (v: string) => void;
  disabled: boolean;
}) {
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 250);
  const { data } = useListCustomersQuery(
    { search: debounced || undefined, pageSize: 20 },
    { skip: disabled },
  );
  const options = useMemo(() => {
    const list = (data?.items ?? []).map((c) => ({
      value: String(c.id),
      label: `${c.name} · ${c.email}`,
    }));
    if (current && !list.some((o) => o.value === String(current.id))) {
      list.unshift({ value: String(current.id), label: current.name });
    }
    return list;
  }, [data, current]);
  return (
    <Select
      aria-label="Linked customer"
      placeholder="Search customers by name or email"
      searchable
      clearable
      disabled={disabled}
      data={options}
      value={value || null}
      onChange={(v) => onChange(v ?? '')}
      onSearchChange={setSearch}
      nothingFoundMessage="No customers found"
      filter={({ options: o }) => o}
    />
  );
}

export function ReturnDetailPage() {
  const id = Number(useParams().id);
  // Poll while the form is being read; stop once it's done or failed.
  const cached = returnsApi.endpoints.getReturn.useQueryState(id);
  const status = cached.data?.processingStatus;
  const {
    data: ret,
    error,
    isLoading,
  } = useGetReturnQuery(id, {
    skip: !Number.isInteger(id),
    pollingInterval: status === 'queued' || status === 'processing' ? 1500 : 0,
  });

  if (error) {
    return (
      <Stack>
        <Anchor component={Link} to="/returns" size="sm">
          ← Returns
        </Anchor>
        <Alert color="red">{errorMessage(error, 'Return not found')}</Alert>
      </Stack>
    );
  }
  if (isLoading || !ret) return <Skeleton h={300} />;
  // A new version (saved, or reading finished) starts the form afresh from the server's values.
  return <ReturnView key={`${ret.id}:${ret.version}`} ret={ret} />;
}

function ReturnView({ ret }: { ret: ReturnDto }) {
  const id = ret.id;
  const user = useCurrentUser();
  const canEditRole = usePermission('returns:edit');
  const [update, updateState] = useUpdateReturnMutation();
  const [retry, retryState] = useRetryExtractionMutation();
  const [form, setForm] = useState<FormValues>(() => toForm(ret));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const reading = ret.processingStatus === 'queued' || ret.processingStatus === 'processing';

  const canEdit = canEditRole && EDITABLE_STATES.includes(ret.state) && !reading;
  const set = (key: keyof FormValues) => (value: string) => setForm({ ...form, [key]: value });
  const badge = (field: ExtractionField) => {
    const e = ret.extraction[field];
    if (!e) return null;
    const edited = String(e.value ?? '') !== String(currentValue(ret, field) ?? '');
    return <ConfidenceBadge confidence={e.confidence} edited={edited} />;
  };

  const save = async () => {
    setFieldErrors({});
    const original = toForm(ret);
    const patch: ReturnUpdateInput = { version: ret.version };
    const text = (v: string) => (v.trim() === '' ? null : v.trim());
    if (form.orderNumber !== original.orderNumber) patch.orderNumber = text(form.orderNumber);
    if (form.customerName !== original.customerName) patch.customerName = text(form.customerName);
    if (form.deliveryDate !== original.deliveryDate) patch.deliveryDate = text(form.deliveryDate);
    if (form.reason !== original.reason)
      patch.reason = (text(form.reason) as ReturnUpdateInput['reason']) ?? null;
    if (form.category !== original.category)
      patch.category = (text(form.category) as ReturnUpdateInput['category']) ?? null;
    if (form.currency !== original.currency) patch.currency = text(form.currency);
    if (form.notes !== original.notes) patch.notes = text(form.notes);
    if (form.customerId !== original.customerId)
      patch.customerId = form.customerId ? Number(form.customerId) : null;
    if (form.total !== original.total) {
      const minor = toMinor(form.total);
      if (form.total.trim() && minor === null)
        return setFieldErrors({ totalMinor: 'Use an amount like 77.00' });
      patch.totalMinor = minor;
    }
    if (Object.keys(patch).length === 1) return;
    try {
      await update({ id, patch }).unwrap();
      notifications.show({ color: 'green', message: 'Return saved' });
    } catch (err) {
      const fields = (
        err as {
          data?: { error?: { details?: { fields?: { field: string; message: string }[] } } };
        }
      ).data?.error?.details?.fields;
      if (fields) setFieldErrors(Object.fromEntries(fields.map((f) => [f.field, f.message])));
      else if (errorCode(err) === 'VERSION_CONFLICT') {
        notifications.show({ color: 'orange', message: errorMessage(err) });
      }
    }
  };

  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(ret));

  return (
    <Stack>
      <Anchor component={Link} to="/returns" size="sm">
        ← Returns
      </Anchor>
      <Group justify="space-between" align="flex-end">
        <div>
          <Group gap="sm">
            <Title order={2}>Return #{ret.id}</Title>
            <StateBadge state={ret.state} />
            <ProcessingBadge status={ret.processingStatus} />
          </Group>
          <Text size="sm" c="dimmed">
            Uploaded by {ret.createdBy.name} · {formatDateTime(ret.createdAt, user.timezone)}
          </Text>
        </div>
      </Group>

      {reading && (
        <Alert color="blue" variant="light">
          Reading the form… values appear here in a moment.
        </Alert>
      )}
      {ret.processingStatus === 'failed' && (
        <Alert color="red" variant="light" title="The form couldn't be read">
          <Text size="sm" mb="xs">
            {ret.processingError}
          </Text>
          {canEditRole && (
            <Button
              size="xs"
              variant="white"
              color="red"
              loading={retryState.isLoading}
              onClick={() => retry(id)}
            >
              Try reading again
            </Button>
          )}
          <Text size="xs" mt="xs">
            You can also type the values in yourself below.
          </Text>
        </Alert>
      )}
      {updateState.error && !Object.keys(fieldErrors).length && (
        <Alert color="red" variant="light">
          {errorMessage(updateState.error)}
        </Alert>
      )}

      <Grid gap="lg">
        <Grid.Col span={{ base: 12, lg: 7 }}>
          <Stack>
            <WorkflowPanel ret={ret} />
            <Paper withBorder p="lg" radius="md">
              <Group justify="space-between" mb="md">
                <Text fw={600}>Return details</Text>
                <Text size="xs" c="dimmed">
                  Badges show how sure the reader was. Check amber and red values against the form.
                </Text>
              </Group>
              <Stack gap="sm">
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <Labelled label="Order number" badge={badge('orderNumber')}>
                    <TextInput
                      aria-label="Order number"
                      value={form.orderNumber}
                      onChange={(e) => set('orderNumber')(e.currentTarget.value)}
                      disabled={!canEdit}
                      error={fieldErrors.orderNumber}
                    />
                  </Labelled>
                  <Labelled label="Delivered on" badge={badge('deliveryDate')}>
                    <TextInput
                      aria-label="Delivered on"
                      type="date"
                      value={form.deliveryDate}
                      onChange={(e) => set('deliveryDate')(e.currentTarget.value)}
                      disabled={!canEdit}
                      error={fieldErrors.deliveryDate}
                    />
                  </Labelled>
                  <Labelled label="Customer name on form" badge={badge('customerName')}>
                    <TextInput
                      aria-label="Customer name on form"
                      value={form.customerName}
                      onChange={(e) => set('customerName')(e.currentTarget.value)}
                      disabled={!canEdit}
                      error={fieldErrors.customerName}
                    />
                  </Labelled>
                  <Labelled label="Linked customer">
                    <CustomerPicker
                      value={form.customerId}
                      current={ret.customer}
                      onChange={set('customerId')}
                      disabled={!canEdit}
                    />
                  </Labelled>
                  <Labelled label="Reason" badge={badge('reason')}>
                    <Select
                      aria-label="Reason"
                      data={RETURN_REASONS.map((r) => ({ value: r, label: REASON_LABELS[r] }))}
                      value={form.reason || null}
                      onChange={(v) => set('reason')(v ?? '')}
                      disabled={!canEdit}
                      clearable
                      error={fieldErrors.reason}
                    />
                    {ret.reasonRaw && (
                      <Text size="xs" c="dimmed" mt={4}>
                        On the form: “{ret.reasonRaw}”
                      </Text>
                    )}
                  </Labelled>
                  <Labelled label="Product category" badge={badge('category')}>
                    <Select
                      aria-label="Product category"
                      data={PRODUCT_CATEGORIES.map((c) => ({
                        value: c,
                        label: CATEGORY_LABELS[c],
                      }))}
                      value={form.category || null}
                      onChange={(v) => set('category')(v ?? '')}
                      disabled={!canEdit}
                      clearable
                    />
                  </Labelled>
                  <Labelled label="Total value" badge={badge('total')}>
                    <Group gap="xs" wrap="nowrap">
                      <TextInput
                        aria-label="Currency"
                        w={80}
                        maxLength={3}
                        value={form.currency}
                        onChange={(e) => set('currency')(e.currentTarget.value.toUpperCase())}
                        disabled={!canEdit}
                        error={fieldErrors.currency}
                      />
                      <TextInput
                        aria-label="Total value"
                        style={{ flex: 1 }}
                        inputMode="decimal"
                        value={form.total}
                        onChange={(e) => set('total')(e.currentTarget.value)}
                        disabled={!canEdit}
                        error={fieldErrors.totalMinor}
                      />
                    </Group>
                  </Labelled>
                </SimpleGrid>
                <Labelled label="Customer notes" badge={badge('notes')}>
                  <Textarea
                    aria-label="Customer notes"
                    autosize
                    minRows={2}
                    value={form.notes}
                    onChange={(e) => set('notes')(e.currentTarget.value)}
                    disabled={!canEdit}
                  />
                </Labelled>
                {canEdit && (
                  <Group justify="flex-end">
                    <Button
                      variant="default"
                      disabled={!dirty}
                      onClick={() => setForm(toForm(ret))}
                    >
                      Undo changes
                    </Button>
                    <Button onClick={save} disabled={!dirty} loading={updateState.isLoading}>
                      Save details
                    </Button>
                  </Group>
                )}
              </Stack>
            </Paper>
            <ItemsEditor ret={ret} canEdit={canEdit} />
          </Stack>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 5 }}>
          <Stack>
            <Paper withBorder radius="md">
              <Group justify="space-between" p="sm">
                <Text fw={600} size="sm">
                  {ret.documents[0]?.originalFilename ?? 'Return form'}
                </Text>
                <Anchor
                  href={`/api/returns/${ret.id}/document`}
                  target="_blank"
                  rel="noopener"
                  size="sm"
                >
                  Open
                </Anchor>
              </Group>
              <iframe
                title="Return form"
                src={`/api/returns/${ret.id}/document`}
                style={{
                  width: '100%',
                  height: '70vh',
                  border: 0,
                  borderTop: '1px solid var(--mantine-color-gray-3)',
                }}
              />
            </Paper>
            <HistoryPanel returnId={ret.id} />
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}

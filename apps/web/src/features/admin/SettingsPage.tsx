import type { OrgSettingsDto, OrgSettingsInput } from '@heron/shared';
import {
  Alert,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMemo, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage, fieldErrors } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { useGetSettingsQuery, useSaveSettingsMutation } from './adminApi';

const supported = (kind: 'timeZone' | 'currency'): string[] => {
  const list = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  return list ? list(kind) : [];
};

/** "GBP · British pound" where the browser knows the name. */
function currencyLabel(code: string) {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'currency' }).of(code);
    return name && name !== code ? `${code} · ${name}` : code;
  } catch {
    return code;
  }
}

const initial = (d: OrgSettingsDto): OrgSettingsInput => ({
  timezone: d.timezone,
  currency: d.currency,
  returnWindowDays: d.returnWindowDays,
  refundDeadlineDays: d.refundDeadlineDays,
});

export function SettingsPage() {
  const { data, isLoading, error } = useGetSettingsQuery();
  return (
    <Stack maw={760}>
      <PageHeader title="Organisation settings" subtitle={data?.name} />
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      {/* Keyed by version: after a save (here or elsewhere) the form starts from the saved values. */}
      {isLoading || !data ? (
        <Skeleton h={320} />
      ) : (
        <SettingsForm key={data.updatedAt} data={data} />
      )}
    </Stack>
  );
}

function SettingsForm({ data }: { data: OrgSettingsDto }) {
  const user = useCurrentUser();
  const [save, { isLoading: saving }] = useSaveSettingsMutation();
  const [form, setForm] = useState<OrgSettingsInput>(() => initial(data));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const timezones = useMemo(() => {
    const list = supported('timeZone');
    return !list.includes(form.timezone) ? [form.timezone, ...list] : list;
  }, [form]);
  const currencies = useMemo(
    () => supported('currency').map((c) => ({ value: c, label: currencyLabel(c) })),
    [],
  );

  const changed =
    form.timezone !== data.timezone ||
    form.currency !== data.currency ||
    form.returnWindowDays !== data.returnWindowDays ||
    form.refundDeadlineDays !== data.refundDeadlineDays;

  const submit = async () => {
    setErrors({});
    try {
      await save(form).unwrap();
      notifications.show({ color: 'green', message: 'Settings saved' });
    } catch (err) {
      const fields = fieldErrors(err);
      if (fields) setErrors(fields);
      else notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <Paper withBorder radius="md" p="lg">
      <Stack gap="lg">
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select
            label="Timezone"
            description="Refund deadlines, overdue returns and report months follow this."
            data={timezones}
            searchable
            value={form.timezone}
            onChange={(v) => v && setForm({ ...form, timezone: v })}
            error={errors.timezone}
            allowDeselect={false}
          />
          <Select
            label="Currency"
            description="The organisation's main currency. Each return keeps the currency on its form."
            data={currencies}
            searchable
            value={form.currency}
            onChange={(v) => v && setForm({ ...form, currency: v })}
            error={errors.currency}
            allowDeselect={false}
          />
          <NumberInput
            label="Return window (N days)"
            description="The last day to return is the delivery date + N, in the customer's timezone. Applies to returns submitted from now on."
            min={1}
            max={365}
            allowDecimal={false}
            value={form.returnWindowDays}
            onChange={(v) => setForm({ ...form, returnWindowDays: Number(v) })}
            error={errors.returnWindowDays}
          />
          <NumberInput
            label="Refund deadline (K days)"
            description="A refund is due K days after the parcel is received. Applies to parcels received from now on; due dates already set stay."
            min={1}
            max={365}
            allowDecimal={false}
            value={form.refundDeadlineDays}
            onChange={(v) => setForm({ ...form, refundDeadlineDays: Number(v) })}
            error={errors.refundDeadlineDays}
          />
        </SimpleGrid>
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            Last changed {formatDateTime(data.updatedAt, user.timezone)}. Every change is in the
            audit history.
          </Text>
          <Group gap="xs">
            <Button variant="default" disabled={!changed} onClick={() => setForm(initial(data))}>
              Undo changes
            </Button>
            <Button onClick={submit} loading={saving} disabled={!changed}>
              Save settings
            </Button>
          </Group>
        </Group>
      </Stack>
    </Paper>
  );
}

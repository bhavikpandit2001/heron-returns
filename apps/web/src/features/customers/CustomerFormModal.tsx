import {
  addressSchema,
  customerCreateSchema,
  type CustomerCreateInput,
  type CustomerDto,
} from '@heron/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { applyFieldErrors, errorMessage } from '../../lib/errors';
import { TIMEZONES } from '../../lib/format';
import { useCreateCustomerMutation, useUpdateCustomerMutation } from './customersApi';

// One form for create and edit. The address is optional on edit: left unticked, the saved
// address stays as it is (it is never sent to the browser).
const formSchema = customerCreateSchema.omit({ address: true }).extend({
  setAddress: z.boolean(),
  address: z.unknown(),
});
type FormValues = z.input<typeof formSchema> & { address: Record<string, string> };

const EMPTY_ADDRESS = { line1: '', line2: '', city: '', region: '', postcode: '', country: '' };

export function CustomerFormModal({
  opened,
  onClose,
  customer,
}: {
  opened: boolean;
  onClose: () => void;
  customer?: CustomerDto | null;
}) {
  const editing = Boolean(customer);
  const [create, createState] = useCreateCustomerMutation();
  const [update, updateState] = useUpdateCustomerMutation();
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema) as never,
    defaultValues: { name: '', email: '', timezone: '', setAddress: false, address: EMPTY_ADDRESS },
  });

  useEffect(() => {
    if (!opened) return;
    form.reset({
      name: customer?.name ?? '',
      email: customer?.email ?? '',
      timezone: customer?.timezone ?? '',
      setAddress: !customer,
      address: EMPTY_ADDRESS,
    });
    createState.reset();
    updateState.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, customer]);

  const setAddress = useWatch({ control: form.control, name: 'setAddress' });
  const error = createState.error ?? updateState.error;

  const onSubmit = form.handleSubmit(async (values) => {
    let address: CustomerCreateInput['address'];
    if (values.setAddress) {
      const parsed = addressSchema.safeParse(values.address);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          form.setError(`address.${issue.path.join('.')}` as never, { message: issue.message });
        }
        return;
      }
      address = parsed.data;
    }
    const base = { name: values.name, email: values.email, timezone: values.timezone };
    try {
      if (customer) {
        await update({
          id: customer.id,
          patch: { ...base, ...(address ? { address } : {}) },
        }).unwrap();
      } else {
        await create({ ...base, address }).unwrap();
      }
      notifications.show({
        color: 'green',
        message: editing ? 'Customer saved' : 'Customer added',
      });
      onClose();
    } catch (err) {
      applyFieldErrors(err, form.setError);
    }
  });

  const e = form.formState.errors;
  const addr = (e.address ?? {}) as Record<string, { message?: string }>;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={editing ? 'Edit customer' : 'Add customer'}
      size="lg"
    >
      <form onSubmit={onSubmit} noValidate>
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput label="Name" error={e.name?.message} {...form.register('name')} />
            <TextInput
              label="Email"
              type="email"
              error={e.email?.message}
              {...form.register('email')}
            />
          </SimpleGrid>
          <Controller
            control={form.control}
            name="timezone"
            render={({ field }) => (
              <Select
                label="Timezone"
                description="Return windows are counted in the customer's timezone"
                data={TIMEZONES}
                searchable
                value={field.value || null}
                onChange={(v) => field.onChange(v ?? '')}
                error={e.timezone?.message}
              />
            )}
          />

          {editing && (
            <Checkbox
              label={
                customer?.hasAddress
                  ? 'Replace the saved delivery address'
                  : 'Add a delivery address'
              }
              {...form.register('setAddress')}
            />
          )}
          {editing && customer?.hasAddress && !setAddress && (
            <Text size="sm" c="dimmed">
              🔒 A delivery address is saved. It's hidden: only admins can view it, when booking a
              collection.
            </Text>
          )}
          {setAddress && (
            <>
              <Text size="sm" fw={600}>
                Delivery address {editing ? '' : '(optional)'}
              </Text>
              <TextInput
                label="Address line 1"
                error={addr.line1?.message}
                {...form.register('address.line1')}
              />
              <TextInput label="Address line 2" {...form.register('address.line2')} />
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <TextInput
                  label="City"
                  error={addr.city?.message}
                  {...form.register('address.city')}
                />
                <TextInput label="Region / state" {...form.register('address.region')} />
                <TextInput
                  label="Postcode"
                  error={addr.postcode?.message}
                  {...form.register('address.postcode')}
                />
                <TextInput
                  label="Country code"
                  placeholder="GB"
                  maxLength={2}
                  error={addr.country?.message}
                  {...form.register('address.country')}
                />
              </SimpleGrid>
              <Text size="xs" c="dimmed">
                Once saved, the address is encrypted and hidden from agents.
              </Text>
            </>
          )}

          {error && !applyFieldErrors(error, () => undefined) && (
            <Alert color="red" variant="light">
              {errorMessage(error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={createState.isLoading || updateState.isLoading}>
              {editing ? 'Save' : 'Add customer'}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

import { PRODUCT_CATEGORIES, productCreateSchema, type ProductCreateInput } from '@heron/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Button,
  Group,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import type { z } from 'zod';
import { applyFieldErrors, errorMessage } from '../../lib/errors';
import { CATEGORY_LABELS } from '../../lib/format';
import { useCreateProductMutation } from './productsApi';

const categoryOptions = PRODUCT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }));

export function ProductFormModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [create, { isLoading, error, reset }] = useCreateProductMutation();
  const form = useForm<z.input<typeof productCreateSchema>, unknown, ProductCreateInput>({
    resolver: zodResolver(productCreateSchema),
    defaultValues: { sku: '', name: '', category: 'other', initialStock: 0 },
  });

  useEffect(() => {
    if (opened) {
      form.reset();
      reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await create(values).unwrap();
      notifications.show({ color: 'green', message: `Added ${values.sku}` });
      onClose();
    } catch (err) {
      applyFieldErrors(err, form.setError);
    }
  });
  const e = form.formState.errors;

  return (
    <Modal opened={opened} onClose={onClose} title="Add product">
      <form onSubmit={onSubmit} noValidate>
        <Stack>
          <SimpleGrid cols={2}>
            <TextInput
              label="SKU"
              placeholder="EL-4410"
              error={e.sku?.message}
              {...form.register('sku')}
            />
            <Controller
              control={form.control}
              name="category"
              render={({ field }) => (
                <Select
                  label="Category"
                  data={categoryOptions}
                  value={field.value}
                  onChange={(v) => field.onChange(v ?? 'other')}
                  allowDeselect={false}
                  error={e.category?.message}
                />
              )}
            />
          </SimpleGrid>
          <TextInput label="Name" error={e.name?.message} {...form.register('name')} />
          <Controller
            control={form.control}
            name="initialStock"
            render={({ field }) => (
              <NumberInput
                label="Opening stock"
                description="Recorded as the first stock movement"
                min={0}
                allowDecimal={false}
                value={field.value ?? 0}
                onChange={(v) => field.onChange(typeof v === 'number' ? v : 0)}
                error={e.initialStock?.message}
              />
            )}
          />
          {error && (
            <Alert color="red" variant="light">
              {errorMessage(error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isLoading}>
              Add product
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

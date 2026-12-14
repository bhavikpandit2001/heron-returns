import { stockAdjustmentSchema, type StockAdjustmentInput } from '@heron/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Grid,
  Group,
  NumberInput,
  Paper,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useParams } from 'react-router-dom';
import type { z } from 'zod';
import { Pager } from '../../components/ListControls';
import { errorMessage } from '../../lib/errors';
import { CATEGORY_LABELS, formatDateTime } from '../../lib/format';
import { useCurrentUser, usePermission } from '../../lib/usePermission';
import { useAdjustStockMutation, useGetProductQuery, useListMovementsQuery } from './productsApi';
import { StockLevel } from './StockBadge';

const MOVEMENT_COLORS = { restock: 'green', shipment: 'blue', adjustment: 'gray' } as const;

function AdjustStockForm({ productId, stock }: { productId: number; stock: number }) {
  const [adjust, { isLoading, error, reset }] = useAdjustStockMutation();
  const form = useForm<z.input<typeof stockAdjustmentSchema>, unknown, StockAdjustmentInput>({
    resolver: zodResolver(stockAdjustmentSchema),
    defaultValues: { delta: 0, reason: '' },
  });
  const delta = useWatch({ control: form.control, name: 'delta' });
  const after = stock + (Number(delta) || 0);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const updated = await adjust({ id: productId, ...values }).unwrap();
      notifications.show({ color: 'green', message: `Stock is now ${updated.stock}` });
      form.reset({ delta: 0, reason: '' });
    } catch {
      // Shown below; the most common case is going below zero.
    }
  });

  return (
    <Paper withBorder p="md" radius="md" bg="gray.0">
      <form onSubmit={onSubmit} noValidate>
        <Stack gap="sm">
          <Text fw={600} size="sm">
            Adjust stock
          </Text>
          <Group grow align="flex-start">
            <Controller
              control={form.control}
              name="delta"
              render={({ field }) => (
                <NumberInput
                  label="Change (+/−)"
                  allowDecimal={false}
                  value={field.value as number}
                  onChange={(v) => {
                    field.onChange(typeof v === 'number' ? v : 0);
                    reset();
                  }}
                  error={form.formState.errors.delta?.message}
                />
              )}
            />
            <TextInput
              label="Reason"
              placeholder="e.g. Stock count 14 Dec"
              error={form.formState.errors.reason?.message}
              {...form.register('reason')}
            />
          </Group>
          {Number(delta) !== 0 && after >= 0 && (
            <Text size="xs" c="dimmed">
              Stock will go from {stock} to {after}.
            </Text>
          )}
          {error && (
            <Alert color="red" variant="light">
              {errorMessage(error)}
            </Alert>
          )}
          <Group>
            <Button type="submit" size="sm" loading={isLoading}>
              Apply adjustment
            </Button>
          </Group>
        </Stack>
      </form>
    </Paper>
  );
}

export function ProductDetailPage() {
  const id = Number(useParams().id);
  const user = useCurrentUser();
  const canAdjust = usePermission('stock:adjust');
  const [page, setPage] = useState(1);
  const product = useGetProductQuery(id, { skip: !Number.isInteger(id) });
  const movements = useListMovementsQuery({ id, page }, { skip: !Number.isInteger(id) });

  if (product.error) {
    return (
      <Stack>
        <Anchor component={Link} to="/products">
          ← Products
        </Anchor>
        <Alert color="red">{errorMessage(product.error, 'Product not found')}</Alert>
      </Stack>
    );
  }
  const p = product.data;

  return (
    <Stack>
      <Anchor component={Link} to="/products" size="sm">
        ← Products
      </Anchor>
      {!p ? (
        <Skeleton h={120} />
      ) : (
        <Grid gap="lg">
          <Grid.Col span={{ base: 12, md: 5 }}>
            <Paper withBorder p="lg" radius="md">
              <Text ff="monospace" c="dimmed" size="sm">
                {p.sku}
              </Text>
              <Title order={3}>{p.name}</Title>
              <Text size="sm" c="dimmed" mb="md">
                {CATEGORY_LABELS[p.category]}
              </Text>
              <Text size="sm" c="dimmed">
                Current stock
              </Text>
              <Text fz={28} fw={700} mb="md">
                <StockLevel stock={p.stock} />{' '}
                {p.stock > 0 && (
                  <Text span size="md" c="dimmed">
                    units
                  </Text>
                )}
              </Text>
              {canAdjust && <AdjustStockForm productId={p.id} stock={p.stock} />}
            </Paper>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 7 }}>
            <Paper withBorder radius="md">
              <Text fw={600} p="md" pb={0}>
                Movement history
              </Text>
              <Table verticalSpacing="xs" fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>When</Table.Th>
                    <Table.Th>Type</Table.Th>
                    <Table.Th ta="right">Change</Table.Th>
                    <Table.Th ta="right">After</Table.Th>
                    <Table.Th>By / reason</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {movements.data?.items.map((m) => (
                    <Table.Tr key={m.id}>
                      <Table.Td>{formatDateTime(m.createdAt, user.timezone)}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color={MOVEMENT_COLORS[m.type]}>
                          {m.type}
                        </Badge>
                      </Table.Td>
                      <Table.Td ta="right" c={m.quantity < 0 ? 'red.7' : 'green.8'}>
                        {m.quantity > 0 ? `+${m.quantity}` : `−${-m.quantity}`}
                      </Table.Td>
                      <Table.Td ta="right">{m.stockAfter}</Table.Td>
                      <Table.Td>
                        {m.actor.name ?? (m.actor.type === 'system' ? 'System' : m.actor.type)}
                        {m.reason && (
                          <Text span c="dimmed">
                            {' '}
                            · {m.reason}
                          </Text>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              {movements.data && (
                <Pager
                  page={page}
                  pageSize={movements.data.pageSize}
                  total={movements.data.total}
                  onChange={setPage}
                />
              )}
            </Paper>
          </Grid.Col>
        </Grid>
      )}
    </Stack>
  );
}

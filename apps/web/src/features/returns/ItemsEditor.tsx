import type { ItemExtraction, ReturnDto } from '@heron/shared';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Paper,
  Select,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMemo, useState } from 'react';
import { errorCode, errorMessage } from '../../lib/errors';
import { useReportDirty } from './editGuard';
import { formatMoney, fromMinor, toMinor } from '../../lib/format';
import { useListProductsQuery } from '../products/productsApi';
import { ConfidenceBadge } from './badges';
import { useUpdateReturnItemsMutation } from './returnsApi';

interface Row {
  key: string;
  id?: number;
  sku: string;
  description: string;
  quantity: string;
  unitPrice: string;
  productId: string;
  extracted: ItemExtraction | null;
}

const toRows = (ret: ReturnDto): Row[] =>
  ret.items.map((i) => ({
    key: `i${i.id}`,
    id: i.id,
    sku: i.sku ?? '',
    description: i.description ?? '',
    quantity: i.quantity === null ? '' : String(i.quantity),
    unitPrice: fromMinor(i.unitPriceMinor),
    productId: i.product ? String(i.product.id) : '',
    extracted: i.extracted,
  }));

/** Lowest confidence across the row's fields: one badge per row keeps the table readable. */
const rowConfidence = (e: ItemExtraction) =>
  Math.min(e.sku, e.description, e.quantity, e.unitPrice);

let nextKey = 0;

export function ItemsEditor({ ret, canEdit }: { ret: ReturnDto; canEdit: boolean }) {
  const [rows, setRows] = useState<Row[]>(() => toRows(ret));
  const [error, setError] = useState<string | null>(null);
  const [save, { isLoading }] = useUpdateReturnItemsMutation();
  // The catalogue is small; one page of up to 100 products, filtered in the picker.
  const { data: products } = useListProductsQuery({ pageSize: 100 }, { skip: !canEdit });

  const productOptions = useMemo(() => {
    const list = (products?.items ?? []).map((p) => ({
      value: String(p.id),
      label: `${p.sku} · ${p.name}`,
    }));
    for (const i of ret.items) {
      if (i.product && !list.some((o) => o.value === String(i.product!.id))) {
        list.push({ value: String(i.product.id), label: `${i.product.sku} · ${i.product.name}` });
      }
    }
    return list;
  }, [products, ret.items]);

  const update = (key: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  /** Picking a product fills an empty SKU/description; typing a known SKU suggests the product. */
  const pickProduct = (row: Row, productId: string) => {
    const p = products?.items.find((x) => String(x.id) === productId);
    update(row.key, {
      productId,
      sku: row.sku || p?.sku || '',
      description: row.description || p?.name || '',
    });
  };
  const changeSku = (row: Row, sku: string) => {
    const match = products?.items.find((p) => p.sku === sku.trim().toUpperCase());
    update(row.key, { sku, ...(match && !row.productId ? { productId: String(match.id) } : {}) });
  };

  const dirty =
    JSON.stringify(rows.map(({ key: _k, ...r }) => r)) !==
    JSON.stringify(toRows(ret).map(({ key: _k, ...r }) => r));
  const guard = useReportDirty('items', dirty);
  const sum = rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (toMinor(r.unitPrice) ?? 0), 0);
  const mismatch = ret.totalMinor !== null && rows.length > 0 && sum !== ret.totalMinor;

  const submit = async () => {
    setError(null);
    for (const r of rows) {
      if (r.unitPrice && toMinor(r.unitPrice) === null)
        return setError(`Check the unit price "${r.unitPrice}".`);
      if (r.quantity && !/^\d+$/.test(r.quantity))
        return setError(`Check the quantity "${r.quantity}".`);
    }
    try {
      await save({
        id: ret.id,
        version: ret.version,
        items: rows.map((r) => ({
          ...(r.id ? { id: r.id } : {}),
          sku: r.sku.trim() || null,
          description: r.description.trim() || null,
          quantity: r.quantity ? Number(r.quantity) : null,
          unitPriceMinor: toMinor(r.unitPrice),
          productId: r.productId ? Number(r.productId) : null,
        })),
      }).unwrap();
      notifications.show({ color: 'green', message: 'Items saved' });
    } catch (err) {
      if (errorCode(err) === 'VERSION_CONFLICT') guard.conflict();
      else setError(errorMessage(err));
    }
  };

  return (
    <Paper withBorder radius="md">
      <Group justify="space-between" p="md" pb="xs">
        <Text fw={600}>Items</Text>
        <Text size="sm" c={mismatch ? 'orange.8' : 'dimmed'}>
          Items add up to {formatMoney(sum, ret.currency)}
          {mismatch && ` · form total is ${formatMoney(ret.totalMinor, ret.currency)}`}
        </Text>
      </Group>
      <Table.ScrollContainer minWidth={760}>
        <Table verticalSpacing={6} fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={110}>SKU</Table.Th>
              <Table.Th>Description</Table.Th>
              <Table.Th w={210}>Catalogue product</Table.Th>
              <Table.Th w={70}>Qty</Table.Th>
              <Table.Th w={100}>Unit price</Table.Th>
              <Table.Th w={90} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={6}>
                  <Text c="dimmed" size="sm" ta="center" py="sm">
                    No items{canEdit ? ' yet. Add the returned items below.' : '.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {rows.map((r, i) => (
              <Table.Tr key={r.key}>
                <Table.Td>
                  <TextInput
                    size="xs"
                    aria-label={`SKU, item ${i + 1}`}
                    value={r.sku}
                    onChange={(e) => changeSku(r, e.currentTarget.value)}
                    disabled={!canEdit}
                  />
                </Table.Td>
                <Table.Td>
                  <TextInput
                    size="xs"
                    aria-label={`Description, item ${i + 1}`}
                    value={r.description}
                    onChange={(e) => update(r.key, { description: e.currentTarget.value })}
                    disabled={!canEdit}
                  />
                </Table.Td>
                <Table.Td>
                  <Select
                    size="xs"
                    aria-label={`Catalogue product, item ${i + 1}`}
                    placeholder="Link a product"
                    searchable
                    clearable
                    data={productOptions}
                    value={r.productId || null}
                    onChange={(v) => (v ? pickProduct(r, v) : update(r.key, { productId: '' }))}
                    disabled={!canEdit}
                  />
                </Table.Td>
                <Table.Td>
                  <TextInput
                    size="xs"
                    aria-label={`Quantity, item ${i + 1}`}
                    inputMode="numeric"
                    value={r.quantity}
                    onChange={(e) => update(r.key, { quantity: e.currentTarget.value })}
                    disabled={!canEdit}
                  />
                </Table.Td>
                <Table.Td>
                  <TextInput
                    size="xs"
                    aria-label={`Unit price, item ${i + 1}`}
                    inputMode="decimal"
                    value={r.unitPrice}
                    onChange={(e) => update(r.key, { unitPrice: e.currentTarget.value })}
                    disabled={!canEdit}
                  />
                </Table.Td>
                <Table.Td>
                  <Group gap={4} wrap="nowrap" justify="flex-end">
                    {r.extracted && <ConfidenceBadge confidence={rowConfidence(r.extracted)} />}
                    {canEdit && (
                      <Tooltip label="Remove item">
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label={`Remove item ${i + 1}`}
                          onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                        >
                          ✕
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {error && (
        <Alert color="red" variant="light" mx="md" mb="sm">
          {error}
        </Alert>
      )}
      {canEdit && (
        <Group justify="space-between" p="md" pt="xs">
          <Button
            variant="subtle"
            size="xs"
            onClick={() =>
              setRows((rs) => [
                ...rs,
                {
                  key: `n${nextKey++}`,
                  sku: '',
                  description: '',
                  quantity: '1',
                  unitPrice: '',
                  productId: '',
                  extracted: null,
                },
              ])
            }
          >
            + Add item
          </Button>
          <Group gap="xs">
            <Button
              variant="default"
              size="xs"
              disabled={!dirty}
              onClick={() => setRows(toRows(ret))}
            >
              Undo
            </Button>
            <Button size="xs" disabled={!dirty} loading={isLoading} onClick={submit}>
              Save items
            </Button>
          </Group>
        </Group>
      )}
    </Paper>
  );
}

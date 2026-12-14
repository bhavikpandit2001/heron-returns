import { PRODUCT_CATEGORIES, type ProductCategory } from '@heron/shared';
import { Alert, Button, Paper, SegmentedControl, Skeleton, Table } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pager, SearchBox } from '../../components/ListControls';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage } from '../../lib/errors';
import { CATEGORY_LABELS } from '../../lib/format';
import { usePermission } from '../../lib/usePermission';
import { ProductFormModal } from './ProductFormModal';
import { useListProductsQuery } from './productsApi';
import { StockLevel } from './StockBadge';

const PAGE_SIZE = 25;

export function ProductsPage() {
  const canManage = usePermission('products:manage');
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);
  const [category, setCategory] = useState<'all' | ProductCategory>('all');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, isLoading, error } = useListProductsQuery({
    search: debounced || undefined,
    category: category === 'all' ? undefined : category,
    page,
    pageSize: PAGE_SIZE,
  });

  return (
    <>
      <PageHeader
        title="Products & stock"
        actions={
          <>
            <SearchBox
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="Search SKU or name"
            />
            {canManage && <Button onClick={() => setAdding(true)}>+ Add product</Button>}
          </>
        }
      />
      <SegmentedControl
        mb="md"
        value={category}
        onChange={(v) => {
          setCategory(v as typeof category);
          setPage(1);
        }}
        data={[
          { value: 'all', label: 'All' },
          ...PRODUCT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
        ]}
      />
      {error && (
        <Alert color="red" mb="md">
          {errorMessage(error)}
        </Alert>
      )}
      <Paper withBorder radius="md">
        <Table.ScrollContainer minWidth={600}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>SKU</Table.Th>
                <Table.Th>Name</Table.Th>
                <Table.Th>Category</Table.Th>
                <Table.Th ta="right">Stock</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isLoading &&
                Array.from({ length: 5 }, (_, i) => (
                  <Table.Tr key={i}>
                    <Table.Td colSpan={4}>
                      <Skeleton h={18} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              {data?.items.map((p) => (
                <Table.Tr
                  key={p.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/products/${p.id}`)}
                >
                  <Table.Td ff="monospace">{p.sku}</Table.Td>
                  <Table.Td>{p.name}</Table.Td>
                  <Table.Td>{CATEGORY_LABELS[p.category]}</Table.Td>
                  <Table.Td ta="right">
                    <StockLevel stock={p.stock} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />}
      </Paper>
      <ProductFormModal opened={adding} onClose={() => setAdding(false)} />
    </>
  );
}

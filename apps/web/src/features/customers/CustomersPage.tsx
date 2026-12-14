import type { CustomerDto } from '@heron/shared';
import { Alert, Anchor, Button, Paper, Skeleton, Table, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useState } from 'react';
import { Pager, SearchBox } from '../../components/ListControls';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage } from '../../lib/errors';
import { usePermission } from '../../lib/usePermission';
import { AddressModal } from './AddressModal';
import { CustomerFormModal } from './CustomerFormModal';
import { useListCustomersQuery } from './customersApi';

const PAGE_SIZE = 25;

export function CustomersPage() {
  const canViewAddress = usePermission('customers:viewAddress');
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);
  const [page, setPage] = useState(1);
  const { data, isLoading, isFetching, error } = useListCustomersQuery({
    search: debounced || undefined,
    page,
    pageSize: PAGE_SIZE,
  });
  const [editing, setEditing] = useState<CustomerDto | null | undefined>(undefined);
  const [viewing, setViewing] = useState<CustomerDto | null>(null);

  return (
    <>
      <PageHeader
        title="Customers"
        actions={
          <>
            <SearchBox
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="Search name or email"
            />
            <Button onClick={() => setEditing(null)}>+ Add customer</Button>
          </>
        }
      />
      {error && (
        <Alert color="red" mb="md">
          {errorMessage(error)}
        </Alert>
      )}
      <Paper withBorder radius="md" style={{ opacity: isFetching && !isLoading ? 0.7 : 1 }}>
        <Table.ScrollContainer minWidth={700}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Email</Table.Th>
                <Table.Th>Timezone</Table.Th>
                <Table.Th>Delivery address</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isLoading &&
                Array.from({ length: 5 }, (_, i) => (
                  <Table.Tr key={i}>
                    <Table.Td colSpan={5}>
                      <Skeleton h={18} />
                    </Table.Td>
                  </Table.Tr>
                ))}
              {data?.items.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td fw={500}>{c.name}</Table.Td>
                  <Table.Td>{c.email}</Table.Td>
                  <Table.Td>{c.timezone}</Table.Td>
                  <Table.Td>
                    {!c.hasAddress ? (
                      <Text size="sm" c="dimmed">
                        Not set
                      </Text>
                    ) : canViewAddress ? (
                      <Anchor component="button" size="sm" onClick={() => setViewing(c)}>
                        View for collection
                      </Anchor>
                    ) : (
                      <Text size="sm">🔒 Saved, hidden</Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    <Button size="xs" variant="default" onClick={() => setEditing(c)}>
                      Edit
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />}
      </Paper>

      <CustomerFormModal
        opened={editing !== undefined}
        customer={editing}
        onClose={() => setEditing(undefined)}
      />
      <AddressModal customer={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

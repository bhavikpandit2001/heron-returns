import type { CustomerDto } from '@heron/shared';
import { Alert, Button, Group, Loader, Modal, Paper, Text } from '@mantine/core';
import { useEffect } from 'react';
import { errorMessage } from '../../lib/errors';
import { useLazyGetCustomerAddressQuery } from './customersApi';

/** Admin only. Opening it fetches the address and records the view in the audit log. */
export function AddressModal({
  customer,
  onClose,
}: {
  customer: CustomerDto | null;
  onClose: () => void;
}) {
  const [fetchAddress, { data, isFetching, error, reset }] = useLazyGetCustomerAddressQuery();

  useEffect(() => {
    if (customer) void fetchAddress(customer.id);
    else reset();
  }, [customer, fetchAddress, reset]);

  const a = data?.address;
  return (
    <Modal
      opened={Boolean(customer)}
      onClose={onClose}
      title={`Delivery address · ${customer?.name ?? ''}`}
    >
      <Text size="sm" c="dimmed" mb="sm">
        Viewing is recorded in the audit history.
      </Text>
      {isFetching && <Loader size="sm" />}
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      {a && !isFetching && (
        <Paper withBorder p="md" ff="monospace" fz="sm">
          {customer?.name}
          <br />
          {a.line1}
          {a.line2 && (
            <>
              <br />
              {a.line2}
            </>
          )}
          <br />
          {a.city}
          {a.region ? `, ${a.region}` : ''} {a.postcode}
          <br />
          {a.country}
        </Paper>
      )}
      <Group justify="flex-end" mt="md">
        <Button onClick={onClose}>Close</Button>
      </Group>
    </Modal>
  );
}

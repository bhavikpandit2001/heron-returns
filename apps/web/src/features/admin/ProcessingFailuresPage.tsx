import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Paper,
  Skeleton,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Pager, SearchBox } from '../../components/ListControls';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { StateBadge } from '../returns/badges';
import { useListProcessingFailuresQuery, useRetryExtractionMutation } from '../returns/returnsApi';

const PAGE_SIZE = 25;

/** Admins: every return form that couldn't be read, with a way to try again. */
export function ProcessingFailuresPage() {
  const user = useCurrentUser();
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useListProcessingFailuresQuery({
    page,
    pageSize: PAGE_SIZE,
    search: debounced || undefined,
  });
  const [retry, retrying] = useRetryExtractionMutation();

  async function tryAgain(id: number) {
    try {
      await retry(id).unwrap();
      notifications.show({ color: 'teal', message: `Return #${id} is being read again.` });
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err) });
    }
  }

  return (
    <Stack>
      <PageHeader
        title="Reading failures"
        subtitle="Return forms that couldn't be read, from people and from API keys. Try again, or open the return to fill it in by hand."
        actions={
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Search order, customer or file"
          />
        }
      />
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      <Paper withBorder>
        {isLoading ? (
          <Skeleton h={160} m="sm" />
        ) : data && data.items.length === 0 ? (
          <Text c="dimmed" p="lg" ta="center">
            {debounced ? 'Nothing matches.' : 'No failures: every form has been read. 🎉'}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={820}>
            <Table verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Return</Table.Th>
                  <Table.Th>File</Table.Th>
                  <Table.Th>Uploaded by</Table.Th>
                  <Table.Th>Why it failed</Table.Th>
                  <Table.Th>Failed</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data?.items.map((f) => (
                  <Table.Tr key={f.id}>
                    <Table.Td>
                      <Stack gap={2}>
                        <Anchor component={Link} to={`/returns/${f.id}`} fw={600}>
                          #{f.id}
                          {f.orderNumber ? ` · ${f.orderNumber}` : ''}
                        </Anchor>
                        <Group gap={6}>
                          <StateBadge state={f.state} />
                          {f.customerName && (
                            <Text size="xs" c="dimmed">
                              {f.customerName}
                            </Text>
                          )}
                        </Group>
                      </Stack>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{f.fileName ?? '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      {f.uploadedBy ? (
                        <Group gap={6}>
                          {f.uploadedBy.type === 'api_key' && (
                            <Badge size="xs" variant="light" color="grape">
                              API
                            </Badge>
                          )}
                          <Text size="sm">{f.uploadedBy.name}</Text>
                        </Group>
                      ) : (
                        '—'
                      )}
                    </Table.Td>
                    <Table.Td maw={280}>
                      <Text size="sm">{f.error ?? 'Unknown'}</Text>
                      <Text size="xs" c="dimmed">
                        {f.attempts} {f.attempts === 1 ? 'attempt' : 'attempts'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{formatDateTime(f.failedAt, user.timezone)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Button
                        size="xs"
                        variant="light"
                        loading={retrying.isLoading && retrying.originalArgs === f.id}
                        onClick={() => void tryAgain(f.id)}
                      >
                        Try reading again
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {data && data.total > 0 && (
          <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />
        )}
      </Paper>
    </Stack>
  );
}

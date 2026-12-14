import { Paper, Text } from '@mantine/core';
import { PageHeader } from '../../components/PageHeader';

/** Placeholder until Phase 2 (upload and extraction) and Phase 4 (list). */
export function ReturnsPage() {
  return (
    <>
      <PageHeader title="Returns" />
      <Paper withBorder p="xl" radius="md">
        <Text c="dimmed">Uploading and tracking returns arrives in the next phase.</Text>
      </Paper>
    </>
  );
}

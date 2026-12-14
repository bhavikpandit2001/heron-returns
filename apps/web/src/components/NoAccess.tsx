import { Button, Center, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router-dom';

export function NoAccess({ title = "You don't have access to this page" }: { title?: string }) {
  return (
    <Center py={80}>
      <Stack align="center" gap="xs">
        <Title order={3}>{title}</Title>
        <Text c="dimmed">Ask an admin in your organisation if you need it.</Text>
        <Button component={Link} to="/" variant="light" mt="sm">
          Go to returns
        </Button>
      </Stack>
    </Center>
  );
}

export function NotFound() {
  return <NoAccess title="Page not found" />;
}

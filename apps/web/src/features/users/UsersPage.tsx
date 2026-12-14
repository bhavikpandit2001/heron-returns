import {
  ROLES,
  userCreateSchema,
  type Role,
  type UserCreateInput,
  type UserDto,
} from '@heron/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  PasswordInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Pager } from '../../components/ListControls';
import { PageHeader } from '../../components/PageHeader';
import { applyFieldErrors, errorMessage } from '../../lib/errors';
import { formatDateTime, ROLE_LABELS, TIMEZONES } from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { useCreateUserMutation, useListUsersQuery, useUpdateUserMutation } from './usersApi';

const roleOptions = ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }));

function CreateUserModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [create, { isLoading, error, reset }] = useCreateUserMutation();
  const form = useForm<UserCreateInput>({
    resolver: zodResolver(userCreateSchema),
    defaultValues: { name: '', email: '', role: 'agent', timezone: 'Europe/London', password: '' },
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
      notifications.show({ color: 'green', message: `Added ${values.name}` });
      onClose();
    } catch (err) {
      applyFieldErrors(err, form.setError);
    }
  });
  const e = form.formState.errors;

  return (
    <Modal opened={opened} onClose={onClose} title="Add user">
      <form onSubmit={onSubmit} noValidate>
        <Stack>
          <TextInput label="Name" error={e.name?.message} {...form.register('name')} />
          <TextInput
            label="Email"
            type="email"
            error={e.email?.message}
            {...form.register('email')}
          />
          <SimpleGrid cols={2}>
            <Controller
              control={form.control}
              name="role"
              render={({ field }) => (
                <Select
                  label="Role"
                  data={roleOptions}
                  allowDeselect={false}
                  value={field.value}
                  onChange={(v) => field.onChange(v as Role)}
                />
              )}
            />
            <Controller
              control={form.control}
              name="timezone"
              render={({ field }) => (
                <Select
                  label="Timezone"
                  data={TIMEZONES}
                  searchable
                  value={field.value}
                  onChange={(v) => field.onChange(v ?? '')}
                  error={e.timezone?.message}
                />
              )}
            />
          </SimpleGrid>
          <PasswordInput
            label="Temporary password"
            description="At least 10 characters. Share it with them securely."
            autoComplete="new-password"
            error={e.password?.message}
            {...form.register('password')}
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
              Add user
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function UserRow({ user, isMe }: { user: UserDto; isMe: boolean }) {
  const me = useCurrentUser();
  const [update, { isLoading }] = useUpdateUserMutation();
  const save = async (patch: Parameters<typeof update>[0]['patch'], message: string) => {
    try {
      await update({ id: user.id, patch }).unwrap();
      notifications.show({ color: 'green', message });
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <Table.Tr opacity={user.isActive ? 1 : 0.55}>
      <Table.Td fw={500}>
        {user.name}{' '}
        {isMe && (
          <Badge size="xs" variant="light">
            You
          </Badge>
        )}
      </Table.Td>
      <Table.Td>{user.email}</Table.Td>
      <Table.Td>
        <Select
          size="xs"
          w={130}
          data={roleOptions}
          value={user.role}
          allowDeselect={false}
          disabled={isMe || isLoading}
          onChange={(v) =>
            v &&
            v !== user.role &&
            save({ role: v as Role }, `${user.name} is now ${ROLE_LABELS[v as Role]}`)
          }
          aria-label={`Role for ${user.name}`}
        />
      </Table.Td>
      <Table.Td>{user.timezone}</Table.Td>
      <Table.Td>{formatDateTime(user.lastLoginAt, me.timezone)}</Table.Td>
      <Table.Td>
        <Switch
          checked={user.isActive}
          disabled={isMe || isLoading}
          onChange={(e) =>
            save(
              { isActive: e.currentTarget.checked },
              e.currentTarget.checked ? `${user.name} reactivated` : `${user.name} deactivated`,
            )
          }
          label={user.isActive ? 'Active' : 'Inactive'}
        />
      </Table.Td>
    </Table.Tr>
  );
}

export function UsersPage() {
  const me = useCurrentUser();
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error } = useListUsersQuery({ page, pageSize: 50 });

  return (
    <>
      <PageHeader
        title="Users"
        subtitle="Deactivated users are signed out immediately."
        actions={<Button onClick={() => setAdding(true)}>+ Add user</Button>}
      />
      {error && (
        <Alert color="red" mb="md">
          {errorMessage(error)}
        </Alert>
      )}
      <Paper withBorder radius="md">
        <Table.ScrollContainer minWidth={800}>
          <Table verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Email</Table.Th>
                <Table.Th>Role</Table.Th>
                <Table.Th>Timezone</Table.Th>
                <Table.Th>Last sign-in</Table.Th>
                <Table.Th>Status</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data?.items.map((u) => (
                <UserRow key={u.id} user={u} isMe={u.id === me.id} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {data && (
          <Pager page={page} pageSize={data.pageSize} total={data.total} onChange={setPage} />
        )}
      </Paper>
      <CreateUserModal opened={adding} onClose={() => setAdding(false)} />
    </>
  );
}

import { can, type Permission } from '@heron/shared';
import {
  AppShell,
  Avatar,
  Burger,
  Group,
  NavLink,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useEffect } from 'react';
import { NavLink as RouterNavLink, Outlet, useLocation } from 'react-router-dom';
import { useLogoutMutation } from '../features/auth/authApi';
import { takeAccountChangedNotice } from '../lib/authSync';
import { initials, ROLE_LABELS } from '../lib/format';
import { useLiveUpdates } from '../lib/liveUpdates';
import { useCurrentUser } from '../lib/usePermission';
import classes from './AppLayout.module.css';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  permission?: Permission;
}

const WORK: NavItem[] = [
  { to: '/returns', label: 'Returns', icon: '📦' },
  { to: '/customers', label: 'Customers', icon: '👥', permission: 'customers:manage' },
  { to: '/products', label: 'Products & stock', icon: '🏷️' },
];

const ADMIN: NavItem[] = [
  { to: '/reports', label: 'Reports', icon: '📊', permission: 'reports:view' },
  { to: '/rules', label: 'Approval rules', icon: '⚖️', permission: 'rules:manage' },
  { to: '/users', label: 'Users', icon: '🧑‍💼', permission: 'users:manage' },
  { to: '/api-keys', label: 'API keys', icon: '🔑', permission: 'apiKeys:manage' },
  { to: '/webhooks', label: 'Webhooks', icon: '🔔', permission: 'webhooks:manage' },
  { to: '/reading-failures', label: 'Reading failures', icon: '⚠️', permission: 'processing:view' },
  { to: '/audit', label: 'Audit history', icon: '🕘', permission: 'audit:view' },
  { to: '/settings', label: 'Settings', icon: '⚙️', permission: 'settings:manage' },
];

export function AppLayout() {
  const user = useCurrentUser();
  const [opened, { toggle, close }] = useDisclosure();
  const [logout, { isLoading: signingOut }] = useLogoutMutation();
  const location = useLocation();
  useLiveUpdates();
  useEffect(() => {
    if (takeAccountChangedNotice()) {
      notifications.show({
        color: 'blue',
        title: 'Account changed in another tab',
        message: `You're now signed in as ${user.name} (${ROLE_LABELS[user.role]}) in every tab.`,
      });
    }
  }, [user.name, user.role]);

  const visible = (items: NavItem[]) =>
    items.filter((i) => !i.permission || can(user.role, i.permission));
  const renderItems = (items: NavItem[]) =>
    visible(items).map((item) => (
      <NavLink
        key={item.to}
        component={RouterNavLink}
        to={item.to}
        label={item.label}
        leftSection={<span aria-hidden>{item.icon}</span>}
        active={location.pathname.startsWith(item.to)}
        onClick={close}
        className={classes.link}
      />
    ));
  const adminItems = visible(ADMIN);

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 232, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="lg"
    >
      <AppShell.Header className={classes.header}>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="sm">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Menu" />
            <Text fw={700}>{user.organisation.name}</Text>
          </Group>
          <Group gap="sm">
            <Avatar color="heron" radius="xl" size={30}>
              {initials(user.name)}
            </Avatar>
            <div>
              <Text size="sm" fw={600} lh={1.2}>
                {user.name}
              </Text>
              <Text size="xs" c="dimmed" lh={1.2}>
                {ROLE_LABELS[user.role]}
              </Text>
            </div>
            <UnstyledButton
              className={classes.signOut}
              onClick={() => logout()}
              disabled={signingOut}
            >
              Sign out
            </UnstyledButton>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar className={classes.navbar} p="sm">
        <Group gap={8} px="xs" pb="md" className={classes.brand}>
          <span className={classes.logo}>H</span>
          Heron Returns
        </Group>
        <Stack gap={2}>
          <Text className={classes.group}>Work</Text>
          {renderItems(WORK)}
          {adminItems.length > 0 && <Text className={classes.group}>Admin</Text>}
          {renderItems(ADMIN)}
        </Stack>
        <Text className={classes.footer}>
          {user.organisation.name} · {user.organisation.timezone}
        </Text>
      </AppShell.Navbar>

      <AppShell.Main className={classes.main}>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}

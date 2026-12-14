import type { RuleDto } from '@heron/shared';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Skeleton,
  Stack,
  Switch,
  Text,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { errorMessage } from '../../lib/errors';
import { useCurrentUser } from '../../lib/usePermission';
import { describeRule } from './describeRule';
import { RuleFormModal } from './RuleFormModal';
import {
  useDeleteRuleMutation,
  useListRulesQuery,
  useReorderRulesMutation,
  useUpdateRuleMutation,
} from './rulesApi';

export function RulesPage() {
  const user = useCurrentUser();
  const { data, isLoading, error } = useListRulesQuery();
  const [reorder] = useReorderRulesMutation();
  const [update] = useUpdateRuleMutation();
  const [remove, removeState] = useDeleteRuleMutation();
  const [editing, setEditing] = useState<RuleDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<RuleDto | null>(null);
  const rules = data?.items ?? [];

  const move = async (index: number, by: -1 | 1) => {
    const ids = rules.map((r) => r.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id!);
    try {
      await reorder(ids).unwrap();
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  const toggle = async (rule: RuleDto, enabled: boolean) => {
    try {
      await update({ id: rule.id, patch: { enabled } }).unwrap();
    } catch (err) {
      notifications.show({ color: 'red', message: errorMessage(err) });
    }
  };

  return (
    <Stack>
      <PageHeader
        title="Approval rules"
        subtitle="Checked from the top when a return is submitted. The first rule that matches decides; if none match, the return is approved automatically at Normal priority."
        actions={<Button onClick={() => setEditing('new')}>Add rule</Button>}
      />
      {error && <Alert color="red">{errorMessage(error)}</Alert>}
      {isLoading && <Skeleton h={120} />}
      {!isLoading && rules.length === 0 && (
        <Paper withBorder p="xl" radius="md">
          <Text c="dimmed" ta="center">
            No rules yet: every submitted return is approved automatically.
          </Text>
        </Paper>
      )}
      <Stack gap="xs">
        {rules.map((rule, i) => {
          const { when, then } = describeRule(rule, user.organisation.currency);
          return (
            <Paper key={rule.id} withBorder p="md" radius="md" opacity={rule.enabled ? 1 : 0.6}>
              <Group wrap="nowrap" align="flex-start">
                <Stack gap={2} align="center">
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    aria-label={`Move ${rule.name} up`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    ▲
                  </ActionIcon>
                  <Text size="sm" fw={700} c="dimmed">
                    {i + 1}
                  </Text>
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    aria-label={`Move ${rule.name} down`}
                    disabled={i === rules.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    ▼
                  </ActionIcon>
                </Stack>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Group gap="xs">
                    <Text fw={600}>{rule.name}</Text>
                    {!rule.enabled && (
                      <Badge size="sm" color="gray" variant="light">
                        Off
                      </Badge>
                    )}
                    {rule.outcome.type === 'reject' && (
                      <Badge size="sm" color="red" variant="light">
                        Rejects
                      </Badge>
                    )}
                  </Group>
                  <Text size="sm" mt={4}>
                    {when}
                  </Text>
                  <Text size="sm" c="dimmed">
                    → {then}
                  </Text>
                </div>
                <Group gap="xs" wrap="nowrap">
                  <Tooltip label={rule.enabled ? 'Turn off' : 'Turn on'}>
                    <Switch
                      aria-label={`${rule.name} on`}
                      checked={rule.enabled}
                      onChange={(e) => toggle(rule, e.currentTarget.checked)}
                    />
                  </Tooltip>
                  <Button size="xs" variant="default" onClick={() => setEditing(rule)}>
                    Edit
                  </Button>
                  <Button size="xs" variant="subtle" color="red" onClick={() => setDeleting(rule)}>
                    Delete
                  </Button>
                </Group>
              </Group>
            </Paper>
          );
        })}
      </Stack>

      {editing && (
        <RuleFormModal rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
      <Modal opened={!!deleting} onClose={() => setDeleting(null)} title="Delete rule" centered>
        <Text size="sm">
          Delete <b>{deleting?.name}</b>? Returns it already decided keep a note of it. To stop
          using it for a while, turn it off instead.
        </Text>
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button
            color="red"
            loading={removeState.isLoading}
            onClick={async () => {
              try {
                await remove(deleting!.id).unwrap();
                notifications.show({ color: 'green', message: 'Rule deleted' });
              } catch (err) {
                notifications.show({ color: 'red', message: errorMessage(err) });
              }
              setDeleting(null);
            }}
          >
            Delete
          </Button>
        </Group>
      </Modal>
    </Stack>
  );
}

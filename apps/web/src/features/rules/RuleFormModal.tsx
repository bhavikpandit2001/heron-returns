import {
  APPROVER_GROUPS,
  MAX_RULE_CONDITIONS,
  OPERATORS_FOR,
  PRIORITIES,
  PRODUCT_CATEGORIES,
  RETURN_REASONS,
  RULE_FIELDS,
  type RuleDto,
  type RuleField,
  type RuleInput,
  type RuleOperator,
  type RulePreviewDto,
} from '@heron/shared';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Modal,
  MultiSelect,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../../lib/errors';
import {
  CATEGORY_LABELS,
  formatDateTime,
  formatMoney,
  fromMinor,
  PRIORITY_LABELS,
  REASON_LABELS,
  toMinor,
} from '../../lib/format';
import { useCurrentUser } from '../../lib/usePermission';
import { useListUsersQuery } from '../users/usersApi';
import { FIELD_LABELS, GROUP_LABELS, OPERATOR_LABELS } from './describeRule';
import { useCreateRuleMutation, usePreviewRuleMutation, useUpdateRuleMutation } from './rulesApi';

/** A condition as the form holds it: text, so half-typed values don't get lost. */
interface ConditionForm {
  key: number;
  field: RuleField;
  operator: RuleOperator;
  value: string;
  values: string[];
}

interface FormState {
  name: string;
  enabled: boolean;
  combinator: 'and' | 'or';
  conditions: ConditionForm[];
  outcomeType: 'require_approval' | 'reject';
  approvalsRequired: string;
  approverGroup: (typeof APPROVER_GROUPS)[number];
  userIds: string[];
  priority: (typeof PRIORITIES)[number];
  rejectReason: string;
}

let nextKey = 1;
const isEnumField = (f: RuleField) => f === 'reason' || f === 'category';

function valueToText(field: RuleField, v: unknown): string {
  return field === 'totalValue' ? fromMinor(Number(v)) : String(v ?? '');
}

function toForm(rule: RuleDto | null): FormState {
  if (!rule) {
    return {
      name: '',
      enabled: true,
      combinator: 'and',
      conditions: [{ key: nextKey++, field: 'totalValue', operator: 'gt', value: '', values: [] }],
      outcomeType: 'require_approval',
      approvalsRequired: '1',
      approverGroup: 'admins',
      userIds: [],
      priority: 'normal',
      rejectReason: '',
    };
  }
  const o = rule.outcome;
  return {
    name: rule.name,
    enabled: rule.enabled,
    combinator: rule.combinator,
    conditions: rule.conditions.map((c) => ({
      key: nextKey++,
      field: c.field,
      operator: c.operator,
      value: Array.isArray(c.value) ? '' : valueToText(c.field, c.value),
      values: Array.isArray(c.value) ? c.value.map((v) => valueToText(c.field, v)) : [],
    })),
    outcomeType: o.type,
    approvalsRequired: o.type === 'require_approval' ? String(o.approvalsRequired) : '1',
    approverGroup: o.type === 'require_approval' ? o.approverGroup : 'admins',
    userIds: o.type === 'require_approval' ? o.users.map((u) => String(u.id)) : [],
    priority: o.type === 'require_approval' ? o.priority : 'normal',
    rejectReason: o.type === 'reject' ? o.rejectReason : '',
  };
}

/** Text → the API's value; null when it isn't a valid value for the field. */
function parseValue(field: RuleField, text: string): number | string | null {
  const t = text.trim();
  if (t === '') return null;
  if (field === 'totalValue') return toMinor(t);
  if (field === 'daysSinceDelivery') return /^\d+$/.test(t) ? Number(t) : null;
  return t;
}

function toInput(f: FormState): { input: RuleInput | null; problems: string[] } {
  const problems: string[] = [];
  if (!f.name.trim()) problems.push('Name the rule.');
  const conditions = f.conditions.map((c, i) => {
    const label = `Condition ${i + 1}`;
    if (c.operator === 'in') {
      const values = c.values.map((v) => parseValue(c.field, v));
      if (values.length === 0) problems.push(`${label}: choose at least one value.`);
      if (values.some((v) => v === null)) problems.push(`${label}: check the values.`);
      return { field: c.field, operator: c.operator, value: values as never };
    }
    const value = parseValue(c.field, c.value);
    if (value === null) {
      problems.push(
        `${label}: ${c.field === 'totalValue' ? 'enter an amount like 150.00' : c.field === 'daysSinceDelivery' ? 'enter a whole number of days' : 'choose a value'}.`,
      );
    }
    return { field: c.field, operator: c.operator, value: value as never };
  });
  const required = Number(f.approvalsRequired);
  if (f.outcomeType === 'require_approval' && f.approverGroup === 'users') {
    if (f.userIds.length < required) {
      problems.push(
        `Choose at least ${required} ${required === 1 ? 'person' : 'people'}: each approval must come from a different person.`,
      );
    }
  }
  if (f.outcomeType === 'reject' && !f.rejectReason.trim()) {
    problems.push('Give the reason for rejecting.');
  }
  if (problems.length) return { input: null, problems };
  return {
    problems,
    input: {
      name: f.name.trim(),
      enabled: f.enabled,
      combinator: f.combinator,
      conditions,
      outcome:
        f.outcomeType === 'reject'
          ? { type: 'reject', rejectReason: f.rejectReason.trim() }
          : {
              type: 'require_approval',
              approvalsRequired: required,
              approverGroup: f.approverGroup,
              userIds: f.approverGroup === 'users' ? f.userIds.map(Number) : [],
              priority: f.priority,
            },
    },
  };
}

const ENUM_OPTIONS = {
  reason: RETURN_REASONS.map((r) => ({ value: r, label: REASON_LABELS[r] })),
  category: PRODUCT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
};

function ConditionRow({
  c,
  index,
  currency,
  onChange,
  onRemove,
}: {
  c: ConditionForm;
  index: number;
  currency: string;
  onChange: (patch: Partial<ConditionForm>) => void;
  onRemove?: () => void;
}) {
  const n = index + 1;
  let valueInput;
  if (isEnumField(c.field)) {
    const data = ENUM_OPTIONS[c.field as 'reason' | 'category'];
    valueInput =
      c.operator === 'in' ? (
        <MultiSelect
          aria-label={`Values, condition ${n}`}
          data={data}
          value={c.values}
          onChange={(values) => onChange({ values })}
          placeholder="Choose values"
          style={{ flex: 1 }}
        />
      ) : (
        <Select
          aria-label={`Value, condition ${n}`}
          data={data}
          value={c.value || null}
          onChange={(v) => onChange({ value: v ?? '' })}
          placeholder="Choose"
          style={{ flex: 1 }}
        />
      );
  } else if (c.operator === 'in') {
    valueInput = (
      <TagsInput
        aria-label={`Values, condition ${n}`}
        value={c.values}
        onChange={(values) => onChange({ values })}
        placeholder={
          c.field === 'totalValue' ? 'Type an amount, press Enter' : 'Type days, press Enter'
        }
        style={{ flex: 1 }}
      />
    );
  } else {
    valueInput = (
      <TextInput
        aria-label={`Value, condition ${n}`}
        value={c.value}
        onChange={(e) => onChange({ value: e.currentTarget.value })}
        inputMode={c.field === 'totalValue' ? 'decimal' : 'numeric'}
        leftSection={c.field === 'totalValue' ? <Text size="xs">{currency}</Text> : undefined}
        leftSectionWidth={c.field === 'totalValue' ? 44 : undefined}
        rightSection={c.field === 'daysSinceDelivery' ? <Text size="xs">days</Text> : undefined}
        rightSectionWidth={c.field === 'daysSinceDelivery' ? 44 : undefined}
        placeholder={c.field === 'totalValue' ? '150.00' : '14'}
        style={{ flex: 1 }}
      />
    );
  }
  return (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <Select
        aria-label={`Field, condition ${n}`}
        w={180}
        data={RULE_FIELDS.map((f) => ({ value: f, label: FIELD_LABELS[f] }))}
        value={c.field}
        allowDeselect={false}
        onChange={(v) => {
          const field = v as RuleField;
          // Keep the operator if it still applies; values of another field don't carry over.
          const operator = OPERATORS_FOR[field].includes(c.operator) ? c.operator : 'eq';
          onChange({ field, operator, value: '', values: [] });
        }}
      />
      <Select
        aria-label={`Operator, condition ${n}`}
        w={160}
        data={OPERATORS_FOR[c.field].map((o) => ({ value: o, label: OPERATOR_LABELS[o] }))}
        value={c.operator}
        allowDeselect={false}
        onChange={(v) => onChange({ operator: v as RuleOperator })}
      />
      {valueInput}
      {onRemove && (
        <ActionIcon
          variant="subtle"
          color="red"
          mt={6}
          aria-label={`Remove condition ${n}`}
          onClick={onRemove}
        >
          ✕
        </ActionIcon>
      )}
    </Group>
  );
}

export function RuleFormModal({ rule, onClose }: { rule: RuleDto | null; onClose: () => void }) {
  const user = useCurrentUser();
  const currency = user.organisation.currency;
  const [form, setForm] = useState<FormState>(() => toForm(rule));
  const [problems, setProblems] = useState<string[]>([]);
  const [create, createState] = useCreateRuleMutation();
  const [update, updateState] = useUpdateRuleMutation();
  const { data: users } = useListUsersQuery({ pageSize: 100 });
  const [runPreview, previewState] = usePreviewRuleMutation();
  // The preview belongs to the form as it was; any change hides it until run again.
  const [preview, setPreview] = useState<{ form: FormState; result: RulePreviewDto } | null>(null);
  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  const setCondition = (key: number, patch: Partial<ConditionForm>) =>
    set({ conditions: form.conditions.map((c) => (c.key === key ? { ...c, ...patch } : c)) });

  const approverOptions = (users?.items ?? [])
    .filter((u) => u.isActive && u.role !== 'warehouse')
    .map((u) => ({
      value: String(u.id),
      label: `${u.name} (${u.role === 'admin' ? 'Admin' : 'Agent'})`,
    }));

  const showPreview = async () => {
    const { input, problems } = toInput(form);
    setProblems(problems);
    if (!input) return;
    try {
      const result = await runPreview({ rule: input, ruleId: rule?.id }).unwrap();
      setPreview({ form, result });
    } catch (err) {
      setProblems([errorMessage(err)]);
    }
  };
  const currentPreview = preview?.form === form ? preview.result : null;

  const save = async () => {
    const { input, problems } = toInput(form);
    setProblems(problems);
    if (!input) return;
    try {
      if (rule) await update({ id: rule.id, patch: input }).unwrap();
      else await create(input).unwrap();
      notifications.show({ color: 'green', message: rule ? 'Rule saved' : 'Rule added' });
      onClose();
    } catch (err) {
      const fields = (
        err as { data?: { error?: { details?: { fields?: { message: string }[] } } } }
      ).data?.error?.details?.fields;
      setProblems(fields?.length ? fields.map((f) => f.message) : [errorMessage(err)]);
    }
  };

  return (
    <Modal opened onClose={onClose} title={rule ? 'Edit rule' : 'Add rule'} size="xl" centered>
      <Stack>
        <Group align="flex-end">
          <TextInput
            label="Name"
            placeholder="e.g. High-value electronics"
            value={form.name}
            onChange={(e) => set({ name: e.currentTarget.value })}
            style={{ flex: 1 }}
            data-autofocus
          />
          <Switch
            label="On"
            checked={form.enabled}
            onChange={(e) => set({ enabled: e.currentTarget.checked })}
            mb={8}
          />
        </Group>

        <Paper withBorder p="sm" radius="md">
          <Group justify="space-between" mb="xs">
            <Text fw={600} size="sm">
              When
            </Text>
            {form.conditions.length > 1 && (
              <SegmentedControl
                size="xs"
                value={form.combinator}
                onChange={(v) => set({ combinator: v as 'and' | 'or' })}
                data={[
                  { value: 'and', label: 'All conditions (AND)' },
                  { value: 'or', label: 'Any condition (OR)' },
                ]}
              />
            )}
          </Group>
          <Stack gap="xs">
            {form.conditions.length === 0 && (
              <Text size="sm" c="dimmed">
                No conditions: this rule matches every return that reaches it.
              </Text>
            )}
            {form.conditions.map((c, i) => (
              <ConditionRow
                key={c.key}
                c={c}
                index={i}
                currency={currency}
                onChange={(patch) => setCondition(c.key, patch)}
                onRemove={() => set({ conditions: form.conditions.filter((x) => x.key !== c.key) })}
              />
            ))}
            {form.conditions.length < MAX_RULE_CONDITIONS && (
              <Button
                variant="subtle"
                size="xs"
                w="fit-content"
                onClick={() =>
                  set({
                    conditions: [
                      ...form.conditions,
                      { key: nextKey++, field: 'reason', operator: 'eq', value: '', values: [] },
                    ],
                  })
                }
              >
                + Add condition
              </Button>
            )}
          </Stack>
        </Paper>

        <Paper withBorder p="sm" radius="md">
          <Text fw={600} size="sm" mb="xs">
            Then
          </Text>
          <SegmentedControl
            mb="sm"
            value={form.outcomeType}
            onChange={(v) => set({ outcomeType: v as FormState['outcomeType'] })}
            data={[
              { value: 'require_approval', label: 'Require approval' },
              { value: 'reject', label: 'Reject automatically' },
            ]}
          />
          {form.outcomeType === 'require_approval' ? (
            <Stack gap="xs">
              <Group grow align="flex-start">
                <Select
                  label="Approvals needed"
                  description="Each from a different person"
                  data={['1', '2', '3']}
                  value={form.approvalsRequired}
                  allowDeselect={false}
                  onChange={(v) => set({ approvalsRequired: v ?? '1' })}
                />
                <Select
                  label="From"
                  description="Never the person who submitted it"
                  data={APPROVER_GROUPS.map((g) => ({ value: g, label: GROUP_LABELS[g] }))}
                  value={form.approverGroup}
                  allowDeselect={false}
                  onChange={(v) => set({ approverGroup: v as FormState['approverGroup'] })}
                />
                <Select
                  label="Priority"
                  description="Shown on the return"
                  data={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))}
                  value={form.priority}
                  allowDeselect={false}
                  onChange={(v) => set({ priority: v as FormState['priority'] })}
                />
              </Group>
              {form.approverGroup === 'users' && (
                <MultiSelect
                  label="Approvers"
                  data={approverOptions}
                  value={form.userIds}
                  onChange={(userIds) => set({ userIds })}
                  searchable
                  placeholder="Choose Agents or Admins"
                />
              )}
            </Stack>
          ) : (
            <Textarea
              label="Reason given for rejecting"
              autosize
              minRows={2}
              value={form.rejectReason}
              onChange={(e) => set({ rejectReason: e.currentTarget.value })}
            />
          )}
        </Paper>

        {problems.length > 0 && (
          <Alert color="red" variant="light">
            {problems.map((p) => (
              <Text key={p} size="sm">
                {p}
              </Text>
            ))}
          </Alert>
        )}
        {currentPreview && <RulePreview result={currentPreview} timezone={user.timezone} />}
        <Group justify="space-between">
          <Button variant="light" onClick={showPreview} loading={previewState.isLoading}>
            Preview on recent returns
          </Button>
          <Group>
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={save} loading={createState.isLoading || updateState.isLoading}>
              {rule ? 'Save rule' : 'Add rule'}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

/** What the draft would have caught among recent returns. */
function RulePreview({ result, timezone }: { result: RulePreviewDto; timezone: string }) {
  const earlier = result.matched - result.decides;
  return (
    <Paper withBorder p="md" bg="var(--mantine-color-gray-0)">
      <Stack gap="xs">
        <Text fw={600}>
          {result.checked === 0
            ? 'No returns were submitted in the last 90 days, so there is nothing to compare with.'
            : `Matches ${result.matched} of the last ${result.checked} submitted returns (90 days).`}
        </Text>
        {result.matched > 0 && (
          <Text size="sm" c="dimmed">
            {earlier === 0
              ? `It would decide all ${result.decides}.`
              : `It would decide ${result.decides}; a rule above it gets to the other ${earlier} first.`}{' '}
            Values are the ones each return was submitted with.
          </Text>
        )}
        {result.samples.length > 0 && (
          <Table.ScrollContainer minWidth={640} mah={260}>
            <Table fz="sm" verticalSpacing={4}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Return</Table.Th>
                  <Table.Th>Value</Table.Th>
                  <Table.Th>Reason</Table.Th>
                  <Table.Th>Days</Table.Th>
                  <Table.Th>Submitted</Table.Th>
                  <Table.Th>With this rule</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {result.samples.map((m) => (
                  <Table.Tr key={m.id}>
                    <Table.Td>
                      <Anchor component={Link} to={`/returns/${m.id}`} target="_blank" size="sm">
                        #{m.id}
                        {m.orderNumber ? ` · ${m.orderNumber}` : ''}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{formatMoney(m.totalMinor, m.currency)}</Table.Td>
                    <Table.Td>{m.reason ? REASON_LABELS[m.reason] : '—'}</Table.Td>
                    <Table.Td>{m.daysSinceDelivery}</Table.Td>
                    <Table.Td>{formatDateTime(m.submittedAt, timezone)}</Table.Td>
                    <Table.Td>
                      {m.decidedByDraft ? (
                        <Badge size="sm" variant="light" color="teal">
                          Decides it
                        </Badge>
                      ) : (
                        <Text size="xs" c="dimmed">
                          “{m.earlierRule}” first
                        </Text>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {result.matched > result.samples.length && (
          <Text size="xs" c="dimmed">
            Showing the newest {result.samples.length} of {result.matched}.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

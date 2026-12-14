import {
  CONFIDENCE_HIGH,
  CONFIDENCE_MEDIUM,
  type ProcessingStatus,
  type ReturnState,
} from '@heron/shared';
import { Badge, Loader, Tooltip } from '@mantine/core';
import { STATE_COLORS, STATE_LABELS } from '../../lib/format';

export function StateBadge({ state }: { state: ReturnState }) {
  return (
    <Badge color={STATE_COLORS[state]} variant="light">
      {STATE_LABELS[state]}
    </Badge>
  );
}

const PROCESSING = {
  queued: { color: 'gray', label: 'Queued' },
  processing: { color: 'blue', label: 'Reading form' },
  done: { color: 'green', label: 'Read' },
  failed: { color: 'red', label: 'Reading failed' },
} as const;

export function ProcessingBadge({ status }: { status: ProcessingStatus }) {
  const p = PROCESSING[status];
  return (
    <Badge
      color={p.color}
      variant="dot"
      leftSection={
        status === 'queued' || status === 'processing' ? (
          <Loader size={8} color={p.color} />
        ) : undefined
      }
    >
      {p.label}
    </Badge>
  );
}

/** Green ≥ 0.85, amber ≥ 0.5, red below; "Edited" once a person changed the value. */
export function ConfidenceBadge({
  confidence,
  edited,
}: {
  confidence: number | undefined;
  edited?: boolean;
}) {
  if (edited) {
    return (
      <Tooltip label="Changed by a person after the form was read">
        <Badge size="xs" color="gray" variant="light">
          Edited
        </Badge>
      </Tooltip>
    );
  }
  if (confidence === undefined) return null;
  if (confidence === 0) {
    return (
      <Tooltip label="Not found on the form">
        <Badge size="xs" color="red" variant="light">
          Not found
        </Badge>
      </Tooltip>
    );
  }
  const color =
    confidence >= CONFIDENCE_HIGH ? 'green' : confidence >= CONFIDENCE_MEDIUM ? 'yellow' : 'red';
  const label =
    confidence >= CONFIDENCE_HIGH ? 'High' : confidence >= CONFIDENCE_MEDIUM ? 'Check' : 'Low';
  return (
    <Tooltip label={`Confidence ${Math.round(confidence * 100)}%`}>
      <Badge size="xs" color={color} variant="light">
        {label} · {Math.round(confidence * 100)}%
      </Badge>
    </Tooltip>
  );
}

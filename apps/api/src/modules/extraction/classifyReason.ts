import type { ReturnReason } from '@heron/shared';

/**
 * Maps a reason, as written on the form, to one of the five reasons.
 * - The reason's own name (or a close variant) → high confidence.
 * - Keywords in the customer's own words → medium.
 * - Keywords for more than one reason → the most-matched, lower confidence.
 * - Nothing recognised → Other, low confidence.
 */

export interface ClassifiedReason {
  reason: ReturnReason;
  confidence: number;
}

const EXACT: [RegExp, ReturnReason][] = [
  [/^(damaged|damaged item|item damaged|arrived damaged|faulty|defective|broken)$/, 'damaged'],
  [/^(wrong item|incorrect item|wrong product|wrong item sent|item not ordered)$/, 'wrong_item'],
  [
    /^(not as described|item not as described|not as pictured|not as advertised)$/,
    'not_as_described',
  ],
  [
    /^(changed mind|changed my mind|change of mind|no longer needed|no longer wanted)$/,
    'changed_mind',
  ],
  [/^(other)$/, 'other'],
];

const KEYWORDS: Record<Exclude<ReturnReason, 'other'>, RegExp[]> = {
  damaged: [
    /\bdamage(d)?\b/,
    /\bbroken\b/,
    /\bbroke\b/,
    /\bcrack(ed|s)?\b/,
    /\bchipped\b/,
    /\bsmashed\b/,
    /\bshattered\b/,
    /\bdent(ed)?\b/,
    /\bscratch(ed|es)?\b/,
    /\btorn\b/,
    /\bripped\b/,
    /\bleak(ing|ed|s)?\b/,
    /\bfaulty\b/,
    /\bdefective\b/,
    /\b(doesn'?t|does not|didn'?t|did not|won'?t|will not) (work|turn on|charge|switch on)\b/,
    /\b(stopped|not) working\b/,
    /\bdead on arrival\b/,
  ],
  wrong_item: [
    /\bwrong (item|product|colou?r|model|one|thing|book|version)\b/,
    /\b(sent|received|got|delivered) (me )?(the |a )?(wrong|different|incorrect)\b/,
    /\bincorrect (item|product|colou?r|model)\b/,
    /\bnot what i ordered\b/,
    /\bordered .{1,60}\b(but )?(received|got|was sent|arrived)\b/,
    /\bnot (the )?(item|one) i ordered\b/,
    /\bmissing (item|part|parts|piece)\b/,
  ],
  not_as_described: [
    /\bnot as (described|pictured|advertised|shown)\b/,
    /\b(doesn'?t|does not|didn'?t|did not) (match|look like) (the )?(description|photo|photos|picture|pictures|website|listing|image)\b/,
    /\b(different|differs) (from|to|than) (the )?(description|photo|photos|picture|pictures|website|listing|image)\b/,
    /\b(smaller|bigger|larger|thinner|cheaper looking) than\b/,
    /\b(poor|low|bad) quality\b/,
    /\bmisleading\b/,
    /\blooks (different|nothing like|cheap)\b/,
    /\b(too (small|big|large|tight|loose|short|long))\b/,
    /\b(doesn'?t|does not|didn'?t|did not) fit\b/,
  ],
  changed_mind: [
    /\bchanged? (my|our) mind\b/,
    /\bchange of mind\b/,
    /\bno longer (need|want|required|needed|wanted)\b/,
    /\b(don'?t|do not|didn'?t|did not) (need|want|like|love) (it|them|this|the)\b/,
    /\bfound (it |one )?(cheaper|elsewhere|a better)\b/,
    /\b(ordered|bought) (it |this )?(by mistake|in error|twice)\b/,
    /\bmistaken(ly)? (order|purchase)\b/,
    /\bunwanted( gift)?\b/,
    /\barrived too late\b/,
  ],
};

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyReason(raw: string | null | undefined): ClassifiedReason | null {
  if (!raw || !raw.trim()) return null;
  // "I changed my mind" is the same as "Changed my mind".
  const text = normalise(raw).replace(/^(i|we) (have |'ve )?/, '');

  for (const [re, reason] of EXACT) if (re.test(text)) return { reason, confidence: 0.95 };

  const scores = (Object.keys(KEYWORDS) as (keyof typeof KEYWORDS)[])
    .map((reason) => ({ reason, hits: KEYWORDS[reason].filter((re) => re.test(text)).length }))
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  if (scores.length === 0) return { reason: 'other', confidence: 0.3 };
  const [best, second] = scores;
  if (second && second.hits === best!.hits) {
    // A tie: pick the first by priority order (damaged before wrong item, …) but flag doubt.
    return { reason: best!.reason, confidence: 0.45 };
  }
  if (second) return { reason: best!.reason, confidence: 0.6 };
  return { reason: best!.reason, confidence: best!.hits > 1 ? 0.8 : 0.72 };
}

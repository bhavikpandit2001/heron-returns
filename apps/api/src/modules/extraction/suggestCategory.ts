import type { ProductCategory } from '@heron/shared';

/**
 * Suggests the return's product category from its items, strongest evidence first:
 * 1. the catalogue product an item's SKU matched,
 * 2. the SKU prefix (EL electronics, AP apparel, HM home, BE beauty),
 * 3. words in the description.
 * Items vote, weighted by value, so one cheap accessory doesn't outvote the main item.
 */

export interface CategoryInput {
  sku: string | null;
  description: string | null;
  /** Category of the matched catalogue product, when there is one. */
  productCategory?: ProductCategory | null;
  /** quantity × unit price, when known; used as the vote weight. */
  valueMinor?: number | null;
}

export interface SuggestedCategory {
  category: ProductCategory;
  confidence: number;
}

const PREFIXES: Record<string, ProductCategory> = {
  EL: 'electronics',
  AP: 'apparel',
  HM: 'home',
  BE: 'beauty',
};

const WORDS: [ProductCategory, RegExp][] = [
  [
    'electronics',
    /\b(speaker|headphones?|earbuds?|charger|charging|cable|usb|hdmi|dock|laptop|tablet|phone|camera|keyboard|mouse|monitor|battery|power bank|bluetooth|wireless|router|console|smart ?watch|tv|adapter)\b/,
  ],
  [
    'apparel',
    /\b(jumper|sweater|shirt|t-shirt|tee|dress|skirt|jeans|trousers|shorts|jacket|coat|hoodie|cardigan|socks?|shoes?|boots?|trainers|sneakers|hat|scarf|gloves?|merino|leggings|blouse|top)\b/,
  ],
  [
    'home',
    /\b(bowl|plates?|mug|cup|glass(es)?|cushion|pillow|throw|blanket|lamp|towel|bedding|duvet|sheets?|vase|candle|frame|rug|pan|pot|cutlery|kettle|chair|table|shelf|curtains?)\b/,
  ],
  [
    'beauty',
    /\b(serum|cream|moisturi[sz]er|cleanser|toner|lipstick|mascara|foundation|perfume|fragrance|shampoo|conditioner|sunscreen|spf|lotion|balm|nail|makeup|make-up|skincare)\b/,
  ],
];

function categoryOf(item: CategoryInput): { category: ProductCategory; strength: number } | null {
  if (item.productCategory) return { category: item.productCategory, strength: 0.95 };
  const prefix = item.sku?.toUpperCase().match(/^([A-Z]{2})-/)?.[1];
  if (prefix && PREFIXES[prefix]) return { category: PREFIXES[prefix], strength: 0.8 };
  const text = item.description?.toLowerCase() ?? '';
  for (const [category, re] of WORDS) if (re.test(text)) return { category, strength: 0.65 };
  return null;
}

export function suggestCategory(items: CategoryInput[]): SuggestedCategory {
  const votes = new Map<ProductCategory, { weight: number; strength: number }>();
  let totalWeight = 0;
  for (const item of items) {
    const c = categoryOf(item);
    const weight = Math.max(1, item.valueMinor ?? 1);
    totalWeight += weight;
    if (!c) continue;
    const v = votes.get(c.category) ?? { weight: 0, strength: 0 };
    v.weight += weight;
    v.strength = Math.max(v.strength, c.strength);
    votes.set(c.category, v);
  }
  const ranked = [...votes.entries()].sort((a, b) => b[1].weight - a[1].weight);
  if (ranked.length === 0) return { category: 'other', confidence: items.length ? 0.3 : 0 };

  const [category, best] = ranked[0]!;
  // Share of the return's value that agrees with the winner.
  const agreement = best.weight / totalWeight;
  const confidence = Math.round(best.strength * (0.5 + 0.5 * agreement) * 100) / 100;
  return { category, confidence };
}

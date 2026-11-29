export type PackSuggestionCandidate = {
  id: string;
  name: string;
  category?: string | null;
  quantity: number;
  expiresAt: string;
  assigned?: boolean;
  packs?: unknown[];
};

export type PackSuggestion = {
  selected: Record<string, number>;
  lotCount: number;
  foodCount: number;
  categoryCount: number;
  earliestExpiry: string | null;
  latestExpiry: string | null;
  excludedAssigned: number;
  excludedExpired: number;
};

type SuggestionOptions = {
  maxLines?: number;
  today?: string;
};

const dayMs = 86_400_000;

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dayNumber(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return Number.NaN;
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / dayMs;
}

function normalized(value: string | null | undefined) {
  return (value?.trim() || "Sin categoría").toLocaleLowerCase("es");
}

export function buildPackSuggestion(
  candidates: PackSuggestionCandidate[],
  options: SuggestionOptions = {},
): PackSuggestion {
  const maxLines = Math.max(1, Math.min(24, Math.floor(options.maxLines ?? 8)));
  const today = dayNumber(options.today ?? localDateKey());
  let excludedAssigned = 0;
  let excludedExpired = 0;

  const available = candidates
    .filter((candidate) => {
      if (candidate.assigned || candidate.packs?.length) {
        excludedAssigned += 1;
        return false;
      }
      const expiry = dayNumber(candidate.expiresAt);
      if (!Number.isFinite(expiry) || expiry < today) {
        excludedExpired += 1;
        return false;
      }
      return Number.isFinite(candidate.quantity) && candidate.quantity > 0;
    })
    .map((candidate) => ({ ...candidate, expiry: dayNumber(candidate.expiresAt) }));

  const selected: Record<string, number> = {};
  const chosen: typeof available = [];
  const foodCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  const compare = new Intl.Collator("es", { sensitivity: "base" });

  while (available.length && chosen.length < maxLines) {
    available.sort((left, right) => {
      const leftFood = normalized(left.name);
      const rightFood = normalized(right.name);
      const leftCategory = normalized(left.category);
      const rightCategory = normalized(right.category);
      const leftScore =
        left.expiry - today +
        (foodCounts.get(leftFood) ?? 0) * 180 +
        (categoryCounts.get(leftCategory) ?? 0) * 28;
      const rightScore =
        right.expiry - today +
        (foodCounts.get(rightFood) ?? 0) * 180 +
        (categoryCounts.get(rightCategory) ?? 0) * 28;
      return leftScore - rightScore || left.expiry - right.expiry || compare.compare(left.name, right.name);
    });

    const candidate = available.shift()!;
    const food = normalized(candidate.name);
    const category = normalized(candidate.category);
    selected[candidate.id] = Math.min(1, candidate.quantity);
    chosen.push(candidate);
    foodCounts.set(food, (foodCounts.get(food) ?? 0) + 1);
    categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
  }

  const expiries = chosen.map((candidate) => candidate.expiresAt).sort();
  return {
    selected,
    lotCount: chosen.length,
    foodCount: foodCounts.size,
    categoryCount: categoryCounts.size,
    earliestExpiry: expiries[0] ?? null,
    latestExpiry: expiries.at(-1) ?? null,
    excludedAssigned,
    excludedExpired,
  };
}

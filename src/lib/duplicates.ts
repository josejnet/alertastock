export type DuplicateCandidate = {
  id: string;
  name: string;
  detail: string | null;
  quantity: number;
  unit: string;
  expiresAt: string;
  active: boolean;
  notes: string | null;
};
export type DuplicateGroup = {
  // «copy»: la importación dejó constancia de qué lote copió.
  // «possible»: mismos datos, pero pueden ser dos compras iguales.
  kind: "copy" | "possible";
  // El primero es el que se propone conservar.
  ids: string[];
};

const normalized = (value: string | null) => (value ?? "").trim().toLocaleLowerCase("es");
const copiedFrom = (notes: string | null) => /^snapshot:(c[a-z0-9]{24})$/.exec(notes ?? "")?.[1];

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups.values()].filter((group) => group.length > 1);
}

// Recibe todos los lotes, también los inactivos, porque una copia puede proceder
// de otra que ya no lo está. `items` debe venir del más antiguo al más reciente.
export function findDuplicateGroups(items: DuplicateCandidate[]): DuplicateGroup[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const origin = (item: DuplicateCandidate) => {
    const visited = new Set([item.id]);
    let current = item.id;
    for (;;) {
      const source = copiedFrom(byId.get(current)?.notes ?? null);
      if (!source || visited.has(source)) return current;
      visited.add(source);
      current = source;
    }
  };
  const active = items.filter((item) => item.active);
  const copies = groupBy(active, origin);
  const grouped = new Set(copies.flat().map((item) => item.id));
  const possible = groupBy(
    active.filter((item) => !grouped.has(item.id)),
    (item) =>
      JSON.stringify([
        normalized(item.name),
        normalized(item.detail),
        normalized(item.unit),
        item.quantity,
        item.expiresAt,
      ]),
  );
  const toGroup = (kind: DuplicateGroup["kind"]) => (group: DuplicateCandidate[]) => ({
    kind,
    ids: [...group]
      .sort((a, b) => Number(Boolean(copiedFrom(a.notes))) - Number(Boolean(copiedFrom(b.notes))))
      .map((item) => item.id),
  });
  return [...copies.map(toGroup("copy")), ...possible.map(toGroup("possible"))];
}

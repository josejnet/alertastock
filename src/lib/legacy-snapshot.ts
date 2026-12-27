import { initialCatalog } from "@/lib/catalog";

type Row = { id?: string; name?: string; plannedQuantity?: number };
type ReadableStorage = Pick<Storage, "getItem">;

export const migrationKey = "reservaclara-db-migrated-v1";
const stockKey = "reservaclara-stock-v1";
const packsKey = "reservaclara-packs-v1";
const householdKey = "reservaclara-household-v1";
const nutritionKey = "reservaclara-calorie-settings-v1";
const cachedKeys = [
  stockKey,
  packsKey,
  householdKey,
  nutritionKey,
  "reservaclara-shopping-list-v1",
  "reservaclara-master-v1",
  "reservaclara-categories-v1",
];

// Prisma asigna cuid(); los datos creados en el navegador usan otros formatos.
const isServerId = (id: unknown) => typeof id === "string" && /^c[a-z0-9]{24}$/.test(id);
const isUntouchedDefault = (row: Row) =>
  initialCatalog.some(
    (item, index) =>
      row.id === `${item.name}-${index}` && row.plannedQuantity === item.plannedQuantity,
  );

function read<T>(storage: ReadableStorage, key: string, fallback: T): T {
  try {
    return (JSON.parse(storage.getItem(key) ?? "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

// Devuelve solo lo creado en el navegador antes de existir la base de datos. Lo
// que vino del servidor es una caché: reimportarla duplicaba el inventario.
export function readLegacySnapshot(storage: ReadableStorage) {
  const local = (rows: Row[] | undefined) => (rows ?? []).filter((row) => !isServerId(row.id));
  const stock = read<{ planned?: Row[]; purchases?: Row[] }>(storage, stockKey, {});
  const snapshot = {
    planned: local(stock.planned).filter((row) => !isUntouchedDefault(row)),
    purchases: local(stock.purchases),
    packs: local(read<Row[]>(storage, packsKey, [])),
    members: local(read<Row[]>(storage, householdKey, [])),
    nutrition: read<Record<string, number>>(storage, nutritionKey, {}),
  };
  const hasData =
    snapshot.planned.length +
      snapshot.purchases.length +
      snapshot.packs.length +
      snapshot.members.length >
    0;
  return hasData ? snapshot : null;
}

// Al cerrar sesión se retira la caché para que no la vea otra cuenta. Si aún hay
// una migración pendiente se conserva, porque sería la única copia.
export function clearWorkspaceCache(storage: Storage) {
  if (!storage.getItem(migrationKey)) return;
  for (const key of cachedKeys) storage.removeItem(key);
}

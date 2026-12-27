import { z } from "zod";
import { db } from "@/lib/db";
import { defaultCalorieSettings, type CalorieSettings } from "@/lib/nutrition";
import {
  normalize,
  parseDay,
  upsertCategory,
  type ActionHandler,
  type Tx,
} from "@/lib/workspace/shared";

// Las filas incompletas se omiten una a una: un fichero con una línea mala no
// debe impedir importar el resto.
type Row = Record<string, unknown>;
const rows = z.array(z.record(z.string(), z.unknown())).catch([]);
const importOptions = { maxWait: 10_000, timeout: 30_000 };

const text = (value: unknown) => String(value ?? "").trim();
function positive(value: unknown, fallback = 0) {
  const result = Number(value);
  return Number.isFinite(result) && result > 0 ? result : fallback;
}

async function importPlanned(tx: Tx, userId: string, row: Row) {
  const name = text(row.name);
  if (!name) return null;
  const normalizedName = normalize(name);
  const category = text(row.category);
  const values = {
    plannedQuantity: positive(row.plannedQuantity, 1),
    unit: text(row.unit) || "unidades",
    categoryId: category ? (await upsertCategory(tx, userId, category)).id : null,
  };
  return tx.plannedStock.upsert({
    where: { userId_normalizedName: { userId, normalizedName } },
    update: { ...values, active: true },
    create: { userId, name, normalizedName, ...values },
  });
}

async function importItem(tx: Tx, userId: string, row: Row, notes?: string) {
  const name = text(row.name);
  const quantity = positive(row.quantity);
  const expiresAt = parseDay(text(row.expiresAt));
  if (!name || !quantity || !expiresAt) return null;
  const planned = await tx.plannedStock.findFirst({
    where: { userId, normalizedName: normalize(name), active: true },
  });
  if (!planned) return null;
  const item = await tx.item.create({
    data: {
      userId,
      categoryId: planned.categoryId,
      name: planned.name,
      detail: text(row.detail) || null,
      quantity,
      unit: planned.unit,
      purchaseDate: new Date(),
      expiresAt,
      notes,
    },
  });
  await tx.stockMovement.create({
    data: {
      userId,
      plannedStockId: planned.id,
      itemId: item.id,
      type: "PURCHASE",
      quantity,
    },
  });
  return item;
}

const importPurchases: ActionHandler = async (user, body) => {
  const input = z.object({ planned: rows, purchases: rows }).parse(body);
  const imported = await db.$transaction(async (tx) => {
    for (const row of input.planned) await importPlanned(tx, user.id, row);
    let count = 0;
    for (const row of input.purchases) if (await importItem(tx, user.id, row)) count += 1;
    return count;
  }, importOptions);
  return { data: { ok: true, imported } };
};

const importSnapshot: ActionHandler = async (user, body) => {
  const { snapshot } = z
    .object({
      snapshot: z.object({
        planned: rows,
        purchases: rows,
        members: rows,
        packs: rows,
        nutrition: z.record(z.string(), z.unknown()).catch({}),
      }),
    })
    .parse(body);
  const imported = await db.$transaction(async (tx) => {
    // El navegador también guarda copias de lo que envía el servidor. Una fila
    // cuyo id ya existe en la base es una de esas copias, no un dato antiguo.
    let planned = 0;
    for (const row of snapshot.planned) {
      const id = text(row.id);
      if (id && (await tx.plannedStock.findUnique({ where: { id } }))) continue;
      if (await importPlanned(tx, user.id, row)) planned += 1;
    }

    const itemIds = new Map<string, string>();
    let purchases = 0;
    for (const row of snapshot.purchases) {
      const id = text(row.id);
      const cached = id ? await tx.item.findUnique({ where: { id } }) : null;
      if (cached) {
        if (cached.userId === user.id && cached.status === "ACTIVE") itemIds.set(id, cached.id);
        continue;
      }
      // Marca estable: la migración puede lanzarse desde varias pestañas.
      const sourceKey = `snapshot:${
        id || `${text(row.name)}|${text(row.detail)}|${text(row.quantity)}|${text(row.expiresAt)}`
      }`;
      const alreadyImported = await tx.item.findFirst({
        where: { userId: user.id, notes: sourceKey },
      });
      if (alreadyImported) {
        itemIds.set(id || sourceKey, alreadyImported.id);
        continue;
      }
      const item = await importItem(tx, user.id, row, sourceKey);
      if (!item) continue;
      itemIds.set(id || sourceKey, item.id);
      purchases += 1;
    }

    let members = 0;
    for (const row of snapshot.members) {
      const name = text(row.name);
      if (!name) continue;
      const age = Math.max(0, Math.floor(Number(row.age) || 0));
      const existing = await tx.householdMember.findFirst({
        where: { userId: user.id, name, age },
      });
      if (existing) continue;
      await tx.householdMember.create({
        data: {
          userId: user.id,
          name,
          age,
          dailyCalories: Math.floor(positive(row.dailyCalories)),
        },
      });
      members += 1;
    }

    const nutrition = Object.fromEntries(
      Object.keys(defaultCalorieSettings).flatMap((key) => {
        const value = Math.floor(positive(snapshot.nutrition[key]));
        return value ? [[key, value]] : [];
      }),
    ) as Partial<CalorieSettings>;
    if (Object.keys(nutrition).length) {
      await tx.nutritionSettings.upsert({
        where: { userId: user.id },
        update: nutrition,
        create: { userId: user.id, ...defaultCalorieSettings, ...nutrition },
      });
    }

    let packs = 0;
    for (const row of snapshot.packs) {
      const id = text(row.id);
      const name = text(row.name);
      if (!name || (id && (await tx.pack.findUnique({ where: { id } })))) continue;
      const lines = rows.parse(row.items).flatMap((line) => {
        const itemId = itemIds.get(text(line.itemId ?? line.purchaseId));
        return itemId ? [{ itemId, quantity: positive(line.quantity, 1) }] : [];
      });
      if (!lines.length) continue;
      await tx.pack.create({
        data: {
          userId: user.id,
          name,
          code: text(row.code) || null,
          location: text(row.location) || null,
          expiresAt: parseDay(text(row.expiresAt)),
          items: { create: lines },
        },
      });
      packs += 1;
    }
    return { planned, purchases, members, packs };
  }, importOptions);
  return { data: { ok: true, imported } };
};

export const importActions = { importPurchases, importSnapshot };

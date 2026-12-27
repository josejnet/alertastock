import type { Prisma, User } from "@prisma/client";
import { z } from "zod";
import { requireSession, sessionEmail } from "@/lib/auth";
import { initialCatalog, retiredCatalogNames } from "@/lib/catalog";
import { db } from "@/lib/db";
import { defaultCalorieSettings } from "@/lib/nutrition";

export type Tx = Prisma.TransactionClient;
export type ActionResult = { data: unknown; status?: number };
export type ActionHandler = (user: User, body: unknown) => Promise<ActionResult>;

export class RequestError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const normalize = (value: string) => value.trim().toLocaleLowerCase("es");
export const decimal = (value: unknown) => Number(value ?? 0);
export const catalogCategories = Array.from(
  new Set(initialCatalog.map((item) => item.category)),
);

// Las fechas sin hora se guardan siempre como medianoche UTC. Interpretarlas en
// la zona horaria del servidor las desplazaba un día al volver a leerlas.
export function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || formatDay(date) !== value ? null : date;
}
export function formatDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

export const idField = z.string().min(1);
export const nameField = z.string().trim().min(1);
export const quantityField = z.coerce.number().min(0.001).max(999_999_999);
export const optionalText = z
  .string()
  .nullish()
  .transform((value) => value?.trim() || null);
export const dayField = z.string().transform((value, context) => {
  const date = parseDay(value);
  if (date) return date;
  context.addIssue({ code: "custom", message: "Invalid date" });
  return z.NEVER;
});
export const optionalDay = z
  .union([dayField, z.literal(""), z.null()])
  .optional()
  .transform((value) => value || null);

export async function currentUser() {
  const session = await requireSession();
  const email = sessionEmail(session.username);
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.status !== "ACTIVE") throw new Error("UNAUTHORIZED");
    return existing;
  }
  return db.user.create({
    data: {
      email,
      name: session.username === "jose" ? "Jose" : "Admin",
      role: session.role,
    },
  });
}

export function upsertCategory(client: Tx, userId: string, name: string) {
  const slug = normalize(name);
  return client.category.upsert({
    where: { userId_slug: { userId, slug } },
    update: {},
    create: { userId, name: name.trim(), slug },
  });
}

export async function resolveCategoryId(
  client: Tx,
  userId: string,
  input: { categoryId?: string | null; categoryName?: string | null },
) {
  if (input.categoryId) {
    const category = await client.category.findFirst({
      where: { id: input.categoryId, OR: [{ userId }, { isGlobal: true }] },
    });
    if (!category) throw new RequestError("Category not found", 404);
    return category.id;
  }
  if (!input.categoryName) return null;
  return (await upsertCategory(client, userId, input.categoryName)).id;
}

export async function retireCatalogItems(userId: string) {
  await db.plannedStock.updateMany({
    where: {
      userId,
      active: true,
      normalizedName: { in: retiredCatalogNames.map(normalize) },
    },
    data: { active: false },
  });
}

export async function ensureDefaults(userId: string) {
  await retireCatalogItems(userId);
  // Se cuentan también las líneas desactivadas: un plan vaciado por el usuario
  // no es una cuenta nueva y recrear el catálogo chocaría con esas filas.
  if (await db.plannedStock.count({ where: { userId } })) return;
  const categoryRows = await Promise.all(
    catalogCategories.map((name) => upsertCategory(db, userId, name)),
  );
  const byName = new Map(categoryRows.map((row) => [row.name, row.id]));
  await db.plannedStock.createMany({
    data: initialCatalog.map((item) => ({
      userId,
      name: item.name,
      normalizedName: normalize(item.name),
      plannedQuantity: item.plannedQuantity,
      unit: item.unit,
      categoryId: byName.get(item.category),
    })),
    skipDuplicates: true,
  });
  await db.nutritionSettings.upsert({
    where: { userId },
    update: {},
    create: { userId, ...defaultCalorieSettings },
  });
}

export async function pendingQuantity(
  client: Tx,
  userId: string,
  planned: { name: string; plannedQuantity: unknown },
) {
  const purchased = await client.item.aggregate({
    where: { userId, name: planned.name, status: "ACTIVE" },
    _sum: { quantity: true },
  });
  return Math.max(decimal(planned.plannedQuantity) - decimal(purchased._sum.quantity), 0);
}

export function serializePlanned(item: {
  id: string;
  name: string;
  plannedQuantity: unknown;
  unit: string;
  category?: { name: string } | null;
}) {
  return {
    id: item.id,
    name: item.name,
    category: item.category?.name ?? "Sin categoría",
    plannedQuantity: decimal(item.plannedQuantity),
    unit: item.unit,
  };
}

export function serializeItem(item: {
  id: string;
  name: string;
  detail: string | null;
  quantity: unknown;
  unit: string;
  expiresAt: Date;
  purchaseDate: Date | null;
  status: string;
  category?: { name: string } | null;
  packItems?: {
    pack: { id: string; name: string; code: string | null; location: string | null };
  }[];
}) {
  return {
    id: item.id,
    name: item.name,
    detail: item.detail,
    quantity: decimal(item.quantity),
    unit: item.unit,
    expiresAt: formatDay(item.expiresAt),
    purchaseDate: item.purchaseDate?.toISOString() ?? null,
    status: item.status,
    category: item.category?.name ?? null,
    packs: item.packItems?.map((line) => line.pack) ?? [],
  };
}

export const packInclude = {
  items: {
    where: { item: { status: "ACTIVE" } },
    include: { item: { include: { category: true } } },
  },
} satisfies Prisma.PackInclude;

export function serializePack(pack: Prisma.PackGetPayload<{ include: typeof packInclude }>) {
  return {
    id: pack.id,
    name: pack.name,
    code: pack.code,
    location: pack.location,
    expiresAt: pack.expiresAt ? formatDay(pack.expiresAt) : null,
    items: pack.items.map((line) => ({
      itemId: line.itemId,
      purchaseId: line.itemId,
      name: line.item.name,
      detail: line.item.detail,
      category: line.item.category?.name ?? null,
      // Los packs anteriores a este ajuste pueden superar lo que queda del lote.
      quantity: Math.min(decimal(line.quantity), decimal(line.item.quantity)),
      unit: line.item.unit,
      expiresAt: formatDay(line.item.expiresAt),
    })),
  };
}

export function serializeShoppingItem(item: {
  id: string;
  plannedStockId: string | null;
  name: string;
  desiredQuantity: unknown;
  purchasedQuantity: unknown;
  unit: string;
}) {
  const desiredQuantity = decimal(item.desiredQuantity);
  const purchasedQuantity = decimal(item.purchasedQuantity);
  return {
    id: item.id,
    plannedStockId: item.plannedStockId,
    name: item.name,
    desiredQuantity,
    purchasedQuantity,
    remainingQuantity: Math.max(desiredQuantity - purchasedQuantity, 0),
    unit: item.unit,
  };
}

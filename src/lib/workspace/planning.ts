import { z } from "zod";
import { initialCatalog } from "@/lib/catalog";
import { db } from "@/lib/db";
import { addToShoppingLine } from "@/lib/shopping";
import {
  catalogCategories,
  decimal,
  idField,
  nameField,
  normalize,
  optionalText,
  pendingQuantity,
  quantityField,
  RequestError,
  resolveCategoryId,
  retireCatalogItems,
  serializePlanned,
  serializeShoppingItem,
  upsertCategory,
  type ActionHandler,
} from "@/lib/workspace/shared";

const plannedFields = z.object({
  name: nameField,
  quantity: quantityField,
  unit: nameField,
  categoryId: optionalText,
  categoryName: optionalText,
});

const applySurvivalTemplate: ActionHandler = async (user) => {
  const categoryRows = await Promise.all(
    catalogCategories.map((name) => upsertCategory(db, user.id, name)),
  );
  const categoryBySlug = new Map(categoryRows.map((row) => [row.slug, row.id]));
  await db.$transaction(
    initialCatalog.map((item) => {
      const normalizedName = normalize(item.name);
      const values = {
        plannedQuantity: item.plannedQuantity,
        unit: item.unit,
        categoryId: categoryBySlug.get(normalize(item.category)),
      };
      return db.plannedStock.upsert({
        where: { userId_normalizedName: { userId: user.id, normalizedName } },
        update: { ...values, active: true },
        create: { userId: user.id, name: item.name, normalizedName, ...values },
      });
    }),
  );
  await retireCatalogItems(user.id);
  const planned = await db.plannedStock.findMany({
    where: { userId: user.id, active: true },
    include: { category: true },
    orderBy: { name: "asc" },
  });
  return { data: { planned: planned.map(serializePlanned) } };
};

const createCategory: ActionHandler = async (user, body) => {
  const { name } = z.object({ name: nameField }).parse(body);
  return { data: await upsertCategory(db, user.id, name), status: 201 };
};

const createPlanned: ActionHandler = async (user, body) => {
  const input = plannedFields.parse(body);
  const normalizedName = normalize(input.name);
  const planned = await db.$transaction(async (tx) => {
    const values = {
      plannedQuantity: input.quantity,
      unit: input.unit,
      categoryId: await resolveCategoryId(tx, user.id, input),
    };
    return tx.plannedStock.upsert({
      where: { userId_normalizedName: { userId: user.id, normalizedName } },
      update: { ...values, active: true },
      create: { userId: user.id, name: input.name, normalizedName, ...values },
    });
  });
  return { data: planned, status: 201 };
};

const updatePlanned: ActionHandler = async (user, body) => {
  const input = plannedFields.extend({ id: idField }).parse(body);
  const normalizedName = normalize(input.name);
  await db.$transaction(async (tx) => {
    const previous = await tx.plannedStock.findFirst({
      where: { id: input.id, userId: user.id, active: true },
    });
    if (!previous) throw new RequestError("Planned stock not found", 404);
    const sameName = await tx.plannedStock.findFirst({
      where: { userId: user.id, normalizedName, id: { not: input.id } },
    });
    if (sameName?.active) throw new RequestError("That planned food already exists", 409);
    // Una línea eliminada sigue ocupando el nombre único. Se libera sin borrarla
    // para conservar sus movimientos.
    if (sameName) {
      await tx.plannedStock.update({
        where: { id: sameName.id },
        data: { normalizedName: `${normalizedName}#${sameName.id}` },
      });
    }
    const values = {
      name: input.name,
      unit: input.unit,
      categoryId: await resolveCategoryId(tx, user.id, input),
    };
    await tx.item.updateMany({
      where: { userId: user.id, name: previous.name },
      data: values,
    });
    await tx.shoppingItem.updateMany({
      where: { userId: user.id, name: previous.name },
      data: values,
    });
    await tx.plannedStock.update({
      where: { id: previous.id },
      data: { ...values, normalizedName, plannedQuantity: input.quantity },
    });
  });
  return { data: { ok: true } };
};

const deletePlanned: ActionHandler = async (user, body) => {
  const { id } = z.object({ id: idField }).parse(body);
  await db.plannedStock.updateMany({
    where: { id, userId: user.id },
    data: { active: false },
  });
  return { data: { ok: true } };
};

const addShoppingItem: ActionHandler = async (user, body) => {
  const input = z
    .object({ plannedStockId: idField, quantity: quantityField })
    .parse(body);
  const planned = await db.plannedStock.findFirst({
    where: { id: input.plannedStockId, userId: user.id, active: true },
  });
  if (!planned) throw new RequestError("Planned stock not found");
  const pending = await pendingQuantity(db, user.id, planned);
  const existing = await db.shoppingItem.findUnique({
    where: { userId_plannedStockId: { userId: user.id, plannedStockId: planned.id } },
  });
  const line = addToShoppingLine(
    existing && {
      desiredQuantity: decimal(existing.desiredQuantity),
      purchasedQuantity: decimal(existing.purchasedQuantity),
    },
    input.quantity,
    pending,
  );
  if (line.remainingQuantity <= 0) throw new RequestError("No pending stock");
  const { desiredQuantity } = line;
  const result = existing
    ? await db.shoppingItem.update({
        where: { id: existing.id },
        data: { desiredQuantity, completed: false },
      })
    : await db.shoppingItem.create({
        data: {
          userId: user.id,
          plannedStockId: planned.id,
          name: planned.name,
          categoryId: planned.categoryId,
          desiredQuantity,
          unit: planned.unit,
        },
      });
  return { data: serializeShoppingItem(result) };
};

const removeShoppingItem: ActionHandler = async (user, body) => {
  const { id } = z.object({ id: idField }).parse(body);
  await db.shoppingItem.deleteMany({ where: { id, userId: user.id } });
  return { data: { ok: true } };
};

export const planningActions = {
  applySurvivalTemplate,
  createCategory,
  createPlanned,
  updatePlanned,
  deletePlanned,
  addShoppingItem,
  removeShoppingItem,
};

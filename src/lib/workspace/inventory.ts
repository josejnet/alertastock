import { z } from "zod";
import { db } from "@/lib/db";
import {
  dayField,
  decimal,
  idField,
  optionalDay,
  optionalText,
  pendingQuantity,
  quantityField,
  RequestError,
  serializeItem,
  type ActionHandler,
  type Tx,
} from "@/lib/workspace/shared";

async function activeItem(client: Tx, userId: string, id: string) {
  const item = await client.item.findFirst({ where: { id, userId, status: "ACTIVE" } });
  if (!item) throw new RequestError("Item not found", 404);
  return item;
}

// Un pack no puede contener más unidades de las que quedan en el lote.
async function limitPackLines(tx: Tx, itemId: string, available: number) {
  if (available <= 0) {
    await tx.packItem.deleteMany({ where: { itemId } });
    return;
  }
  await tx.packItem.updateMany({
    where: { itemId, quantity: { gt: available } },
    data: { quantity: available },
  });
}

const createPurchase: ActionHandler = async (user, body) => {
  const input = z
    .object({
      plannedStockId: idField,
      quantity: quantityField,
      expiresAt: dayField,
      purchaseDate: optionalDay,
      detail: optionalText,
      caloriesPerUnit: z.coerce.number().int().min(0).nullish(),
      shoppingItemId: optionalText,
    })
    .parse(body);
  const planned = await db.plannedStock.findFirst({
    where: { userId: user.id, id: input.plannedStockId, active: true },
  });
  if (!planned) throw new RequestError("Planned stock not found");
  if (input.quantity > (await pendingQuantity(db, user.id, planned)))
    throw new RequestError("Purchase exceeds pending stock");
  const shoppingItem = input.shoppingItemId
    ? await db.shoppingItem.findFirst({
        where: {
          id: input.shoppingItemId,
          userId: user.id,
          plannedStockId: planned.id,
          completed: false,
        },
      })
    : null;
  if (
    input.shoppingItemId &&
    (!shoppingItem ||
      input.quantity >
        decimal(shoppingItem.desiredQuantity) - decimal(shoppingItem.purchasedQuantity) + 0.0001)
  )
    throw new RequestError("Purchase exceeds shopping list quantity");
  const item = await db.$transaction(async (tx) => {
    const created = await tx.item.create({
      data: {
        userId: user.id,
        categoryId: planned.categoryId,
        name: planned.name,
        detail: input.detail,
        quantity: input.quantity,
        unit: planned.unit,
        caloriesPerUnit: input.caloriesPerUnit || null,
        purchaseDate: input.purchaseDate ?? new Date(),
        expiresAt: input.expiresAt,
      },
      include: { category: true },
    });
    await tx.stockMovement.create({
      data: {
        userId: user.id,
        plannedStockId: planned.id,
        itemId: created.id,
        type: "PURCHASE",
        quantity: input.quantity,
      },
    });
    if (shoppingItem) {
      const purchasedQuantity = decimal(shoppingItem.purchasedQuantity) + input.quantity;
      await tx.shoppingItem.update({
        where: { id: shoppingItem.id },
        data: {
          purchasedQuantity,
          completed: purchasedQuantity >= decimal(shoppingItem.desiredQuantity) - 0.0001,
        },
      });
    }
    return created;
  });
  return { data: serializeItem(item), status: 201 };
};

const updatePurchase: ActionHandler = async (user, body) => {
  const input = z
    .object({
      itemId: idField,
      plannedStockId: optionalText,
      detail: optionalText,
      quantity: quantityField,
      expiresAt: dayField,
    })
    .parse(body);
  const item = await activeItem(db, user.id, input.itemId);
  const planned = await db.plannedStock.findFirst({
    where: input.plannedStockId
      ? { id: input.plannedStockId, userId: user.id, active: true }
      : { userId: user.id, name: item.name, active: true },
  });
  if (!planned) throw new RequestError("Planned stock not found");
  const others = await db.item.aggregate({
    where: { userId: user.id, name: planned.name, status: "ACTIVE", NOT: { id: item.id } },
    _sum: { quantity: true },
  });
  const totalAfterUpdate = decimal(others._sum.quantity) + input.quantity;
  if (
    (planned.name !== item.name || input.quantity > decimal(item.quantity)) &&
    totalAfterUpdate > decimal(planned.plannedQuantity)
  )
    throw new RequestError("Quantity exceeds pending stock objective");
  const updated = await db.$transaction(async (tx) => {
    const result = await tx.item.update({
      where: { id: item.id },
      data: {
        name: planned.name,
        categoryId: planned.categoryId,
        unit: planned.unit,
        detail: input.detail,
        quantity: input.quantity,
        expiresAt: input.expiresAt,
      },
      include: { category: true },
    });
    await limitPackLines(tx, item.id, input.quantity);
    await tx.stockMovement.updateMany({
      where: { userId: user.id, itemId: item.id },
      data: { plannedStockId: planned.id },
    });
    return result;
  });
  return { data: serializeItem(updated) };
};

const deletePurchase: ActionHandler = async (user, body) => {
  const { itemId } = z.object({ itemId: idField }).parse(body);
  const item = await activeItem(db, user.id, itemId);
  await db.item.delete({ where: { id: item.id } });
  return { data: { ok: true } };
};

const splitPurchase: ActionHandler = async (user, body) => {
  const input = z
    .object({
      itemId: idField,
      packCount: z.coerce.number().int().min(2).max(500),
      quantityPerPack: quantityField,
      detail: optionalText,
    })
    .parse(body);
  const item = await db.item.findFirst({
    where: { id: input.itemId, userId: user.id, status: "ACTIVE" },
    include: { packItems: true },
  });
  if (!item) throw new RequestError("Item not found", 404);
  if (item.packItems.length)
    throw new RequestError("Remove the item from its packs before splitting it");
  if (Math.abs(input.quantityPerPack * input.packCount - decimal(item.quantity)) > 0.0001)
    throw new RequestError("The packs must use the complete lot quantity");
  const children = await db.$transaction(async (tx) => {
    await tx.item.update({
      where: { id: item.id },
      data: {
        status: "DISCARDED",
        quantity: 0,
        notes: `Dividido en ${input.packCount} sublotes`,
      },
    });
    return Promise.all(
      Array.from({ length: input.packCount }, (_, index) =>
        tx.item.create({
          data: {
            userId: user.id,
            categoryId: item.categoryId,
            name: item.name,
            detail: `${input.detail || item.detail || "Pack"} ${index + 1}/${input.packCount}`,
            quantity: input.quantityPerPack,
            unit: item.unit,
            caloriesPerUnit: item.caloriesPerUnit,
            purchaseDate: item.purchaseDate,
            expiresAt: item.expiresAt,
          },
          include: { category: true },
        }),
      ),
    );
  });
  return { data: children.map(serializeItem) };
};

const consume: ActionHandler = async (user, body) => {
  const input = z
    .object({ itemId: idField, quantity: quantityField.default(1) })
    .parse(body);
  await db.$transaction(async (tx) => {
    const item = await activeItem(tx, user.id, input.itemId);
    if (input.quantity > decimal(item.quantity))
      throw new RequestError("Consumption exceeds available quantity");
    const remaining = Math.round((decimal(item.quantity) - input.quantity) * 1000) / 1000;
    await tx.item.update({
      where: { id: item.id },
      data: { quantity: remaining, ...(remaining <= 0 ? { status: "CONSUMED" as const } : {}) },
    });
    await limitPackLines(tx, item.id, remaining);
    await tx.stockMovement.create({
      data: {
        userId: user.id,
        itemId: item.id,
        type: "CONSUMPTION",
        quantity: input.quantity,
      },
    });
  });
  return { data: { ok: true } };
};

export const inventoryActions = {
  createPurchase,
  updatePurchase,
  deletePurchase,
  splitPurchase,
  consume,
};

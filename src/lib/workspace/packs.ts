import { z } from "zod";
import { db } from "@/lib/db";
import {
  decimal,
  idField,
  nameField,
  optionalDay,
  packInclude,
  quantityField,
  RequestError,
  serializePack,
  type ActionHandler,
} from "@/lib/workspace/shared";

const packFields = z.object({
  name: nameField,
  code: nameField,
  location: nameField,
  expiresAt: optionalDay,
  items: z
    .array(
      z
        .object({
          itemId: z.string().nullish(),
          purchaseId: z.string().nullish(),
          quantity: quantityField.default(1),
        })
        .transform((line) => ({
          itemId: line.itemId ?? line.purchaseId ?? "",
          quantity: line.quantity,
        })),
    )
    .min(1),
});
type PackLines = z.infer<typeof packFields>["items"];

async function assertPackLines(userId: string, lines: PackLines) {
  const itemIds = lines.map((line) => line.itemId);
  if (new Set(itemIds).size !== itemIds.length || itemIds.some((id) => !id))
    throw new RequestError("Invalid pack lines");
  const ownedItems = await db.item.findMany({
    where: { userId, id: { in: itemIds }, status: "ACTIVE" },
  });
  if (ownedItems.length !== itemIds.length) throw new RequestError("Invalid inventory item");
  const available = new Map(ownedItems.map((item) => [item.id, decimal(item.quantity)]));
  if (lines.some((line) => line.quantity > (available.get(line.itemId) ?? 0)))
    throw new RequestError("Pack quantity exceeds inventory");
}

const createPack: ActionHandler = async (user, body) => {
  const { items, ...fields } = packFields.parse(body);
  await assertPackLines(user.id, items);
  const pack = await db.pack.create({
    data: { userId: user.id, ...fields, items: { create: items } },
    include: packInclude,
  });
  return { data: serializePack(pack), status: 201 };
};

const updatePack: ActionHandler = async (user, body) => {
  const { id, items, ...fields } = packFields.extend({ id: idField }).parse(body);
  const owned = await db.pack.findFirst({ where: { id, userId: user.id } });
  if (!owned) throw new RequestError("Pack not found", 404);
  await assertPackLines(user.id, items);
  const pack = await db.$transaction(async (tx) => {
    await tx.packItem.deleteMany({ where: { packId: id } });
    return tx.pack.update({
      where: { id },
      data: { ...fields, items: { create: items } },
      include: packInclude,
    });
  });
  return { data: serializePack(pack) };
};

const deletePack: ActionHandler = async (user, body) => {
  const { id } = z.object({ id: idField }).parse(body);
  await db.pack.deleteMany({ where: { id, userId: user.id } });
  return { data: { ok: true } };
};

const removePackItem: ActionHandler = async (user, body) => {
  const { packId, itemId } = z.object({ packId: idField, itemId: idField }).parse(body);
  const owned = await db.packItem.findFirst({
    where: { packId, itemId, pack: { userId: user.id } },
  });
  if (!owned) throw new RequestError("Pack item not found", 404);
  await db.packItem.delete({ where: { id: owned.id } });
  return { data: { ok: true } };
};

export const packActions = { createPack, updatePack, deletePack, removePackItem };

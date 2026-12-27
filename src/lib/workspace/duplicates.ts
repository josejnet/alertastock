import { z } from "zod";
import { db } from "@/lib/db";
import { findDuplicateGroups } from "@/lib/duplicates";
import {
  decimal,
  formatDay,
  idField,
  RequestError,
  serializeItem,
  type ActionHandler,
  type Tx,
} from "@/lib/workspace/shared";

async function loadGroups(client: Tx, userId: string) {
  const items = await client.item.findMany({
    where: { userId },
    include: {
      category: true,
      packItems: {
        include: { pack: { select: { id: true, name: true, code: true, location: true } } },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const byId = new Map(items.map((item) => [item.id, item]));
  const groups = findDuplicateGroups(
    items.map((item) => ({
      id: item.id,
      name: item.name,
      detail: item.detail,
      quantity: decimal(item.quantity),
      unit: item.unit,
      expiresAt: formatDay(item.expiresAt),
      active: item.status === "ACTIVE",
      notes: item.notes,
    })),
  );
  return { byId, groups };
}

const findDuplicates: ActionHandler = async (user) => {
  const { byId, groups } = await loadGroups(db, user.id);
  return {
    data: {
      groups: groups.map((group) => ({
        kind: group.kind,
        lots: group.ids.map((id) => {
          const item = byId.get(id)!;
          return { ...serializeItem(item), createdAt: item.createdAt.toISOString() };
        }),
      })),
    },
  };
};

const mergeDuplicates: ActionHandler = async (user, body) => {
  const { keepId, removeIds } = z
    .object({ keepId: idField, removeIds: z.array(idField).min(1) })
    .parse(body);
  await db.$transaction(async (tx) => {
    // Se recalcula aquí: la pantalla puede estar desactualizada.
    const { byId, groups } = await loadGroups(tx, user.id);
    const group = groups.find((candidate) => candidate.ids.includes(keepId));
    if (!group || removeIds.some((id) => id === keepId || !group.ids.includes(id)))
      throw new RequestError("Those lots are no longer duplicates", 409);
    const keeper = byId.get(keepId)!;
    const keeperPacks = new Set(keeper.packItems.map((line) => line.packId));
    for (const id of new Set(removeIds)) {
      const copy = byId.get(id)!;
      for (const line of copy.packItems) {
        // El lote conservado ocupa el hueco de la copia, salvo que ya esté en ese pack.
        if (keeperPacks.has(line.packId)) {
          await tx.packItem.delete({ where: { id: line.id } });
          continue;
        }
        keeperPacks.add(line.packId);
        await tx.packItem.update({
          where: { id: line.id },
          data: {
            itemId: keepId,
            quantity: Math.min(decimal(line.quantity), decimal(keeper.quantity)),
          },
        });
      }
      // Se descarta en vez de borrarse: conserva sus datos y la marca de importación.
      await tx.item.update({ where: { id }, data: { status: "DISCARDED" } });
      await tx.stockMovement.create({
        data: {
          userId: user.id,
          itemId: id,
          type: "ADJUSTMENT",
          quantity: decimal(copy.quantity),
          notes: `Duplicado de ${keepId}`,
        },
      });
    }
  });
  return { data: { ok: true } };
};

export const duplicateActions = { findDuplicates, mergeDuplicates };

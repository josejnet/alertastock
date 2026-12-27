import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startApi } from "./helpers/api.mjs";

let api;
let userNumber = 0;
before(async () => { api = await startApi(); });
after(() => api?.stop());

async function account() {
  api.signIn(`duplicados${(userNumber += 1)}`);
  await api.load();
  return (await api.post("createPlanned", { name: "Prueba", quantity: 100, unit: "kg" })).body;
}
const buy = async (food, quantity, extra = {}) =>
  (await api.post("createPurchase", { plannedStockId: food.id, quantity, expiresAt: "2028-03-10", ...extra })).body;
// Reproduce la copia que creaba la migración anterior.
async function copyOf(id) {
  const { userId, categoryId, name, detail, quantity, unit, expiresAt } = await api.db.item.findUnique({ where: { id } });
  return api.db.item.create({
    data: { userId, categoryId, name, detail, quantity, unit, expiresAt, notes: `snapshot:${id}` },
  });
}
const pack = (name, itemId, quantity) =>
  api.post("createPack", { name, code: name, location: "Garaje", items: [{ itemId, quantity }] });
const groups = async () =>
  (await api.post("findDuplicates")).body.groups.map((group) => [group.kind, group.lots.map((lot) => lot.id)]);

test("reconoce copias, y copias de copias, aunque se hayan consumido en parte", async () => {
  const lot = await buy(await account(), 5);
  const first = await copyOf(lot.id);
  const second = await copyOf(first.id);
  await api.post("consume", { itemId: first.id, quantity: 2 });
  assert.deepEqual(await groups(), [["copy", [lot.id, first.id, second.id]]]);
  await api.post("deletePurchase", { itemId: lot.id });
  assert.deepEqual(await groups(), [["copy", [first.id, second.id]]]);
});

test("dos compras iguales son solo un posible duplicado", async () => {
  const food = await account();
  const one = await buy(food, 5);
  const two = await buy(food, 5, { detail: " " });
  await buy(food, 4);
  await buy(food, 5, { detail: "Integral" });
  await buy(food, 5, { expiresAt: "2028-03-11" });
  assert.deepEqual(await groups(), [["possible", [one.id, two.id]]]);
});

test("fusionar retira la copia y conserva sus packs", async () => {
  const lot = await buy(await account(), 5);
  const copy = await copyOf(lot.id);
  await api.post("consume", { itemId: lot.id, quantity: 2 });
  await pack("Comun", lot.id, 1);
  const common = (await api.load()).body.packs[0];
  await api.db.packItem.create({ data: { packId: common.id, itemId: copy.id, quantity: 1 } });
  await pack("Solo copia", copy.id, 5);
  assert.equal((await api.post("mergeDuplicates", { keepId: lot.id, removeIds: [copy.id] })).status, 200);

  const state = (await api.load()).body;
  assert.deepEqual(state.purchases.map((item) => [item.id, item.quantity]), [[lot.id, 3]]);
  const packed = Object.fromEntries(state.packs.map((item) => [item.name, item.items.map((line) => [line.itemId, line.quantity])]));
  assert.deepEqual(packed, { Comun: [[lot.id, 1]], "Solo copia": [[lot.id, 3]] });
  const discarded = await api.db.item.findUnique({ where: { id: copy.id } });
  assert.equal(discarded.status, "DISCARDED");
  assert.equal(Number(discarded.quantity), 5);
  assert.deepEqual(await groups(), []);
});

test("solo fusiona lotes duplicados de la propia cuenta", async () => {
  const food = await account();
  const lot = await buy(food, 5);
  const copy = await copyOf(lot.id);
  const other = await buy(food, 7);
  const merge = (keepId, removeIds) => api.post("mergeDuplicates", { keepId, removeIds });
  assert.equal((await merge(lot.id, [other.id])).status, 409);
  assert.equal((await merge(lot.id, [lot.id])).status, 409);
  assert.equal((await merge(lot.id, [copy.id, other.id])).status, 409);
  assert.equal((await merge(lot.id, [])).status, 400);
  assert.equal((await api.load()).body.purchases.length, 3);
  await account();
  assert.equal((await merge(lot.id, [copy.id])).status, 409);
  assert.deepEqual(await groups(), []);
});

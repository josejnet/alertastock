import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/api.mjs";

const { clearWorkspaceCache, migrationKey, readLegacySnapshot } = await import("@/lib/legacy-snapshot");
const { initialCatalog, isEquipmentPurchase } = await import("@/lib/catalog");
const { saveWorkspace } = await import("@/lib/workspace-client");

const serverId = "cmb1x2y3z0000abcdefgh1234";
function storage(entries) {
  const data = new Map(Object.entries(entries).map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]));
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
}

test("la caché del servidor y el catálogo sin tocar no son datos antiguos", () => {
  const [first] = initialCatalog;
  assert.equal(readLegacySnapshot(storage({})), null);
  assert.equal(readLegacySnapshot(storage({ "reservaclara-stock-v1": "{roto" })), null);
  assert.equal(readLegacySnapshot(storage({
    "reservaclara-stock-v1": { planned: [{ ...first, id: `${first.name}-0` }, { id: serverId, name: "X" }], purchases: [{ id: serverId, name: "X" }] },
  })), null);
});

test("solo se migra lo creado en el navegador", () => {
  const snapshot = readLegacySnapshot(storage({
    "reservaclara-stock-v1": { purchases: [{ id: serverId, name: "X" }, { id: "3f0c1f0e-0000-4000-8000-000000000000", name: "Y" }] },
  }));
  assert.deepEqual(snapshot.purchases.map((item) => item.name), ["Y"]);
});

test("cerrar sesión borra la caché salvo que quede algo por migrar", () => {
  const pending = storage({ "reservaclara-stock-v1": {} });
  clearWorkspaceCache(pending);
  assert.equal(pending.data.size, 1);
  const migrated = storage({ "reservaclara-stock-v1": {}, "alertastock-dark-mode": "1", [migrationKey]: "1" });
  clearWorkspaceCache(migrated);
  assert.deepEqual([...migrated.data.keys()].sort(), ["alertastock-dark-mode", migrationKey].sort());
});

test("el equipamiento propio se reconoce por categoría", () => {
  assert.ok(isEquipmentPurchase({ name: "Generador", category: "Equipamiento y energía" }));
  assert.ok(isEquipmentPurchase({ name: "Linterna LED" }));
  assert.ok(!isEquipmentPurchase({ name: "Arroz", category: "Cereales" }));
});

test("guardar distingue aceptado, rechazado y sin conexión", async (context) => {
  const reply = (status) => context.mock.method(globalThis, "fetch", async () => Response.json({ id: "1" }, { status }));
  reply(201);
  assert.deepEqual(await saveWorkspace({ action: "x" }), { ok: true, data: { id: "1" }, note: "" });
  for (const status of [400, 401, 409, 500]) {
    reply(status);
    assert.equal((await saveWorkspace({ action: "x" })).ok, false);
  }
  reply(503);
  assert.match((await saveWorkspace({ action: "x" })).note, /solo en este navegador/);
  context.mock.method(globalThis, "fetch", async () => { throw new TypeError("offline"); });
  assert.match((await saveWorkspace({ action: "x" })).note, /solo en este navegador/);
});

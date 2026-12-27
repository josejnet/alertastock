import assert from "node:assert/strict";
import test, { after, before } from "node:test";

// Antes de crear ninguna fecha: el desfase de un día solo aparecía fuera de UTC.
process.env.TZ = "Europe/Madrid";
const { startApi } = await import("./helpers/api.mjs");

let api;
let userNumber = 0;
before(async () => { api = await startApi(); });
after(() => api?.stop());

// Cada prueba usa una cuenta nueva con el catálogo inicial.
async function newAccount() {
  api.signIn(`usuario${(userNumber += 1)}`);
  const { status, body } = await api.load();
  assert.equal(status, 200);
  return body;
}
async function newFood(quantity = 10, name = "Prueba") {
  const { status, body } = await api.post("createPlanned", { name, quantity, unit: "kg", categoryName: "Pruebas" });
  assert.equal(status, 201);
  return body;
}
async function buy(food, quantity, extra = {}) {
  const result = await api.post("createPurchase", { plannedStockId: food.id, quantity, expiresAt: "2028-03-10", ...extra });
  assert.equal(result.status, 201);
  return result.body;
}

test("sin sesión no se accede al workspace", async () => {
  api.signOut();
  assert.equal((await api.load()).status, 401);
  assert.equal((await api.post("deletePack", { id: "x" })).status, 401);
});

test("reimportar la caché del servidor no duplica el inventario", async () => {
  await newAccount();
  const lot = await buy(await newFood(), 5);
  await api.post("createMember", { name: "Ana", age: 40 });
  await api.post("createPack", { name: "Caja", code: "C1", location: "Garaje", items: [{ itemId: lot.id, quantity: 2 }] });
  const cache = (await api.load()).body;
  const { status, body } = await api.post("importSnapshot", { snapshot: cache });
  assert.equal(status, 200);
  assert.deepEqual(body.imported, { planned: 0, purchases: 0, members: 0, packs: 0 });
  const after = (await api.load()).body;
  assert.equal(after.purchases.length, 1);
  assert.equal(after.members.length, 1);
  assert.equal(after.packs.length, 1);
});

test("la caché de otra cuenta no se importa", async () => {
  await newAccount();
  await buy(await newFood(), 5);
  const foreign = (await api.load()).body;
  await newAccount();
  await newFood();
  await api.post("importSnapshot", { snapshot: { purchases: foreign.purchases } });
  assert.equal((await api.load()).body.purchases.length, 0);
});

test("los datos antiguos del navegador se migran una sola vez", async () => {
  await newAccount();
  const snapshot = {
    planned: [{ id: "local-plan", name: "Antiguo", plannedQuantity: 8, unit: "kg" }],
    purchases: [{ id: "local-lote", name: "Antiguo", quantity: 3, expiresAt: "2028-01-01" }],
    packs: [{ id: "local-pack", name: "Caja", items: [{ purchaseId: "local-lote", quantity: 2 }] }],
    members: [{ id: "local-persona", name: "Ana", age: 40 }],
  };
  const first = await api.post("importSnapshot", { snapshot });
  assert.deepEqual(first.body.imported, { planned: 1, purchases: 1, members: 1, packs: 1 });
  const second = await api.post("importSnapshot", { snapshot: { ...snapshot, packs: [] } });
  assert.equal(second.body.imported.purchases, 0);
  const state = (await api.load()).body;
  assert.equal(state.purchases.length, 1);
  assert.equal(state.members.length, 1);
});

test("vaciar el stock objetivo no bloquea la cuenta", async () => {
  await newAccount();
  await api.db.plannedStock.updateMany({ data: { active: false } });
  const { status, body } = await api.load();
  assert.equal(status, 200);
  assert.equal(body.planned.length, 0);
  assert.equal((await api.post("applySurvivalTemplate")).status, 200);
  assert.ok((await api.load()).body.planned.length > 40);
});

test("se puede reutilizar el nombre de un alimento eliminado", async () => {
  await newAccount();
  const deleted = await newFood(10, "Eliminado");
  const food = await newFood(10, "Vigente");
  await buy(food, 4);
  await api.post("deletePlanned", { id: deleted.id });
  const change = { id: food.id, name: "Eliminado", quantity: 12, unit: "kg" };
  assert.equal((await api.post("updatePlanned", change)).status, 200);
  const state = (await api.load()).body;
  assert.equal(state.purchases[0].name, "Eliminado");
  assert.deepEqual(state.planned.filter((item) => item.name === "Eliminado").map((item) => item.id), [food.id]);
});

test("renombrar con un nombre en uso no toca los lotes", async () => {
  await newAccount();
  await newFood(10, "Ocupado");
  const food = await newFood(10, "Original");
  await buy(food, 4);
  const result = await api.post("updatePlanned", { id: food.id, name: "Ocupado", quantity: 5, unit: "kg" });
  assert.equal(result.status, 409);
  assert.equal((await api.load()).body.purchases[0].name, "Original");
});

test("la lista de compra admite repetir un alimento ya comprado en parte", async () => {
  await newAccount();
  const food = await newFood(10);
  const add = (quantity) => api.post("addShoppingItem", { plannedStockId: food.id, quantity });
  await buy(food, 6, { shoppingItemId: (await add(6)).body.id });
  const again = await add(3);
  assert.equal(again.body.remainingQuantity, 3);
  assert.equal((await add(5)).body.remainingQuantity, 4, "no supera lo pendiente");
  await buy(food, 4, { shoppingItemId: again.body.id });
  assert.equal((await api.load()).body.shoppingList.length, 0);
  assert.equal((await add(1)).status, 400);
});

test("las caducidades no se desplazan al guardarlas y editarlas", async () => {
  await newAccount();
  const lot = await buy(await newFood(), 2);
  assert.equal(lot.expiresAt, "2028-03-10");
  for (let edits = 0; edits < 2; edits += 1) {
    const [current] = (await api.load()).body.purchases;
    const result = await api.post("updatePurchase", { itemId: lot.id, quantity: 2, expiresAt: current.expiresAt });
    assert.equal(result.body.expiresAt, "2028-03-10");
  }
});

test("los packs rechazan cantidades no positivas o superiores al lote", async () => {
  await newAccount();
  const lot = await buy(await newFood(), 5);
  const create = (quantity) => api.post("createPack", { name: "Caja", code: "C1", location: "Garaje", items: [{ itemId: lot.id, quantity }] });
  for (const quantity of [-5, 0, 6, "x"]) assert.equal((await create(quantity)).status, 400, String(quantity));
  assert.equal((await create(5)).status, 201);
});

test("consumir o reducir un lote ajusta sus packs", async () => {
  await newAccount();
  const lot = await buy(await newFood(), 5);
  await api.post("createPack", { name: "Caja", code: "C1", location: "Garaje", items: [{ itemId: lot.id, quantity: 5 }] });
  const packed = async () => (await api.load()).body.packs[0].items;
  await api.post("consume", { itemId: lot.id, quantity: 2 });
  assert.equal((await packed())[0].quantity, 3);
  await api.post("updatePurchase", { itemId: lot.id, quantity: 1, expiresAt: "2028-03-10" });
  assert.equal((await packed())[0].quantity, 1);
  assert.equal((await api.post("consume", { itemId: lot.id, quantity: 2 })).status, 400);
  await api.post("consume", { itemId: lot.id, quantity: 1 });
  assert.equal((await packed()).length, 0);
});

test("un usuario no puede operar sobre datos de otro", async () => {
  await newAccount();
  const food = await newFood();
  const lot = await buy(food, 5);
  await newAccount();
  assert.equal((await api.post("consume", { itemId: lot.id, quantity: 1 })).status, 404);
  assert.equal((await api.post("deletePurchase", { itemId: lot.id })).status, 404);
  assert.equal((await api.post("createPlanned", { name: "X", quantity: 1, unit: "kg", categoryId: food.categoryId })).status, 404);
  assert.equal((await api.post("createPack", { name: "P", code: "C", location: "L", items: [{ itemId: lot.id }] })).status, 400);
});

test("importar CSV crea objetivos y lotes y omite filas no válidas", async () => {
  await newAccount();
  const { body } = await api.post("importPurchases", {
    planned: [{ name: "Nuevo", plannedQuantity: 5, unit: "kg" }],
    purchases: [
      { name: "Nuevo", quantity: 2, expiresAt: "2028-03-10" },
      { name: "Nuevo", quantity: 2, expiresAt: "2028-02-31" },
      { name: "Desconocido", quantity: 2, expiresAt: "2028-03-10" },
    ],
  });
  assert.equal(body.imported, 1);
});

test("una cuenta de administración suspendida pierde el acceso al momento", async () => {
  const admin = await import("@/app/api/admin/users/route");
  api.signIn("admin", "ADMIN");
  assert.equal((await admin.GET()).status, 200);
  await api.load();
  const self = await api.db.user.findUnique({ where: { email: "admin@reservaclara.local" } });
  const suspendSelf = await admin.PATCH(api.request({ id: self.id, status: "SUSPENDED" }));
  assert.equal(suspendSelf.status, 400);
  await api.db.user.update({ where: { id: self.id }, data: { status: "SUSPENDED" } });
  assert.equal((await admin.GET()).status, 401);
  api.signIn("intruso", "USER");
  assert.equal((await admin.GET()).status, 401);
});

test("el acceso se bloquea tras ocho fallos y el contador vive en la base", async () => {
  const login = await import("@/app/api/auth/login/route");
  const attempt = (password, ip) =>
    login.POST(api.request({ username: "admin", password }, { "x-forwarded-for": ip }));
  assert.equal((await attempt("test-admin-password", "10.0.0.2")).status, 200);
  for (let index = 0; index < 8; index += 1) assert.equal((await attempt("mal", "10.0.0.1")).status, 401);
  assert.equal((await attempt("test-admin-password", "10.0.0.1")).status, 429);
  assert.equal((await attempt("test-admin-password", "10.0.0.2")).status, 200);
  const stored = await api.db.loginAttempt.findMany();
  assert.deepEqual(stored.map((entry) => entry.count), [8]);
});

test("el cron rechaza peticiones si falta CRON_SECRET", async () => {
  delete process.env.CRON_SECRET;
  const cron = await import("@/app/api/cron/expiry-alerts/route");
  const response = await cron.GET(new Request("http://localhost", { headers: { authorization: "Bearer undefined" } }));
  assert.equal(response.status, 401);
});

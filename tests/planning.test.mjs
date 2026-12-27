import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import "./helpers/api.mjs";

const { equipmentCategory, initialCatalog, isEquipmentItem } = await import("@/lib/catalog");
const { buildMacroShoppingProposal } = await import("@/lib/macro-shopping");
const { estimatedMacros } = await import("@/lib/nutrition");
const read = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("la plantilla de seis meses conserva 180 días operativos en todos los macros", async () => {
  const foods = JSON.parse(await read("src/data/survival-foods.json"));
  assert.ok(foods.length > 40);
  assert.ok(!foods.some((food) => food.name === "Cuscús"));
  assert.ok(!foods.some((food) => food.name === "Queso curado/envasado"));

  const totals = foods.reduce(
    (result, food) => {
      assert.ok(food.plannedQuantity > 0, `${food.name}: objetivo inválido`);
      assert.ok(food.unitAmount > 0, `${food.name}: falta peso neto`);
      assert.ok(["g", "ml"].includes(food.unitMeasure), `${food.name}: medida inválida`);
      const factor = food.plannedQuantity * food.unitAmount / 100;
      result.kcal += food.nutrition.kcal * factor;
      result.protein += food.nutrition.protein * factor;
      result.carbs += food.nutrition.carbs * factor;
      result.fat += food.nutrition.fat * factor;
      return result;
    },
    { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  );

  const dailyKcal = 4 * 2100;
  const daily = {
    kcal: dailyKcal,
    protein: dailyKcal * 0.12 / 4,
    carbs: dailyKcal * 0.68 / 4,
    fat: dailyKcal * 0.20 / 9,
  };
  const operationalCoverage = Object.keys(daily).map(
    (key) => totals[key] / daily[key] * 0.85,
  );
  assert.ok(Math.min(...operationalCoverage) >= 180);

  const byName = Object.fromEntries(foods.map((food) => [food.name, food]));
  assert.equal(byName["Atún"].unitAmount, 80);
  assert.equal(byName["Chocolate negro"].unitAmount, 100);
  assert.equal(byName["Galletas/crackers"].unitAmount, 500);
});

test("el catálogo no repite nombres e incluye el equipamiento mínimo", () => {
  const names = initialCatalog.map((item) => item.name);
  assert.equal(new Set(names).size, names.length);
  const equipment = initialCatalog.filter(isEquipmentItem).map((item) => item.name);
  for (const item of ["Hornillo portátil", "Cartuchos de gas para hornillo", "Linterna LED", "Botiquín completo", "Extintor", "Filtro de agua por gravedad"])
    assert.ok(equipment.includes(item), item);
});

test("el seed y la aplicación comparten el mismo equipamiento", async () => {
  const seed = await read("prisma/seed.mjs");
  for (const item of initialCatalog.filter(isEquipmentItem))
    assert.ok(seed.includes(JSON.stringify([item.name, equipmentCategory, item.plannedQuantity, item.unit]).replaceAll(",", ", ")), item.name);
});

test("la propuesta de compra refuerza el nutriente con menor cobertura", () => {
  const planned = ["Arroz", "Atún"].map((name) => ({ id: name, ...initialCatalog.find((item) => item.name === name) }));
  const rice = planned[0].plannedQuantity;
  const [first] = buildMacroShoppingProposal(planned, [{ name: "Arroz", quantity: rice }]);
  assert.equal(first.name, "Atún");
  assert.ok(estimatedMacros("Atún", 1)[first.metric] > 0);
  assert.ok(first.quantity > 0 && first.quantity <= planned[1].plannedQuantity);
  assert.deepEqual(buildMacroShoppingProposal(planned, planned.map((item) => ({ name: item.name, quantity: item.plannedQuantity }))), []);
});

test("la propuesta de compra respeta el máximo de líneas", () => {
  const planned = initialCatalog.map((item) => ({ ...item, id: item.name }));
  assert.equal(buildMacroShoppingProposal(planned, [], 3).length, 3);
});

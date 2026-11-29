import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("el esquema cubre los dominios persistentes de AlertaStock", async () => {
  const schema = await read("prisma/schema.prisma");
  for (const model of ["User", "Category", "PlannedStock", "Item", "Pack", "PackItem", "HouseholdMember", "NutritionSettings", "AlertSettings"]) {
    assert.match(schema, new RegExp(`model ${model}\\s*\\{`));
  }
  assert.match(schema, /age\s+Int/);
  assert.match(schema, /detail\s+String\?/);
  assert.match(schema, /@@unique\(\[userId, normalizedName\]\)/);
  assert.match(schema, /plannedStockId\s+String\?/);
});

test("las mutaciones de workspace exigen sesión y aíslan los recursos por usuario", async () => {
  const route = await read("src/app/api/workspace/route.ts");
  assert.match(route, /requireSession\(\)/);
  assert.match(route, /userId: user\.id/);
  assert.match(route, /action === "createPack"/);
  assert.match(route, /action === "importSnapshot"/);
  assert.match(route, /Pack quantity exceeds inventory/);
  assert.match(route, /Consumption exceeds available quantity/);
  assert.match(route, /action === "updatePurchase"/);
  assert.match(route, /plannedStockId = String\(body\.plannedStockId/);
  assert.match(route, /stockMovement\.updateMany/);
  assert.match(route, /action === "deletePurchase"/);
  assert.match(route, /action === "addShoppingItem"/);
  assert.match(route, /action === "applySurvivalTemplate"/);
  assert.match(route, /Purchase exceeds shopping list quantity/);
  assert.match(route, /db\.\$transaction/);
});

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

test("la navegación expone la revisión de información incompleta", async () => {
  const shell = await read("src/components/app-shell.tsx");
  const section = await read("src/app/dashboard/[section]/page.tsx");
  const review = await read("src/components/data-review-manager.tsx");
  assert.match(shell, /Revisar datos/);
  assert.match(shell, /DataReviewManager/);
  assert.match(section, /revisar: "Revisar datos"/);
  assert.match(review, /Sin detalle a añadir/);
  assert.match(review, /updateDetail\(item, noDetailLabel\)/);
});

test("la lista de compra propone alimentos según el déficit nutricional", async () => {
  const shopping = await read("src/components/shopping-list-manager.tsx");
  const proposal = await read("src/lib/macro-shopping.ts");
  assert.match(shopping, /Propuesta por macronutrientes/);
  assert.match(shopping, /buildMacroShoppingProposal/);
  assert.match(shopping, /action: "addShoppingItem"/);
  assert.match(proposal, /limitingMetric/);
  assert.match(proposal, /14 \/ survivalPlan\.days/);
  assert.match(proposal, /suggestions\.length < maxItems/);
});

test("packs separa los lotes por detalle y conserva la selección individual", async () => {
  const packs = await read("src/components/pack-manager.tsx");
  const suggestions = await read("src/lib/pack-suggestions.ts");
  assert.match(packs, /detailGroups/);
  assert.match(packs, /__sin_detalle__/);
  assert.match(packs, /Añadir lote/);
  assert.match(packs, /Propuesta por caducidad y variedad/);
  assert.match(packs, /buildPackSuggestion/);
  assert.match(packs, /Revisar y cerrar pack/);
  assert.match(suggestions, /foodCounts\.get\(leftFood\).*\* 180/s);
  assert.match(suggestions, /categoryCounts\.get\(leftCategory\).*\* 28/s);
  assert.match(suggestions, /Math\.min\(1, candidate\.quantity\)/);
});

test("el inventario permite reclasificar lotes y conserva todas las categorías", async () => {
  const stock = await read("src/components/stock-manager.tsx");
  assert.match(stock, /name="plannedStockId"/);
  assert.match(stock, /corregir una clasificación sin perder la caducidad ni los packs/);
  assert.match(stock, /initialCatalog\.map\(\(item\) => item\.category\)/);
});

test("el catálogo base incluye equipamiento mínimo para emergencias", async () => {
  const catalog = await read("src/lib/catalog.ts");
  for (const item of ["Hornillo portátil", "Cartuchos de gas para hornillo", "Linterna LED", "Botiquín completo", "Extintor"]) {
    assert.match(catalog, new RegExp(item));
  }
  assert.match(catalog, /Equipamiento y energía/);
  assert.match(catalog, /plannedQuantity: 12, unit: "bidones de 20 L"/);
  assert.match(catalog, /Filtro de agua por gravedad/);
});

test("el cron de correo permanece separado de la API de workspace", async () => {
  const workspace = await read("src/app/api/workspace/route.ts");
  assert.doesNotMatch(workspace, /Resend/);
  assert.doesNotMatch(workspace, /RESEND_API_KEY/);
});

test("el panel ofrece filtros de caducidad y modo oscuro", async () => {
  const calendar = await read("src/components/calendar-manager.tsx");
  const shell = await read("src/components/app-shell.tsx");
  assert.match(calendar, /Caducados/);
  assert.match(calendar, /Esta semana/);
  assert.match(calendar, /Caduca hoy/);
  assert.match(shell, /alertastock-dark-mode/);
});

test("el consumo valida la cantidad antes de habilitar la confirmación", async () => {
  const consumption = await read("src/components/consumption-manager.tsx");
  assert.match(consumption, /consumptionQuantity > 0/);
  assert.match(consumption, /consumptionQuantity <= \(selected\?\.quantity \?\? 0\)/);
  assert.match(consumption, /disabled=\{!isConsumptionValid\}/);
  assert.match(consumption, /aria-invalid=\{!isConsumptionValid\}/);
  assert.match(consumption, /formatQuantity\(remainingQuantity, selected\.unit\)/);
});

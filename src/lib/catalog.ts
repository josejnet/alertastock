import survivalFoods from "@/data/survival-foods.json";

export type CatalogItem = {
  name: string;
  category: string;
  plannedQuantity: number;
  unit: string;
  unitAmount?: number;
  unitMeasure?: "g" | "ml";
};

export const survivalPlan = {
  people: 4,
  days: 180,
  margin: 0.15,
  waterBufferDays: 14,
  waterLitersPerPersonDay: 4,
} as const;

export const equipmentCategory = "Equipamiento y energía";
export const retiredCatalogNames = ["Cuscús", "Queso curado/envasado"] as const;

const foodCatalog: CatalogItem[] = survivalFoods.map((food) => ({
  name: food.name,
  category: food.category,
  plannedQuantity: food.plannedQuantity,
  unit: food.unit,
  unitAmount: food.unitAmount,
  unitMeasure: food.unitMeasure as "g" | "ml",
}));

const equipmentCatalog: CatalogItem[] = [
  { name: "Hornillo portátil", category: equipmentCategory, plannedQuantity: 1, unit: "unidad" },
  { name: "Cartuchos de gas para hornillo", category: equipmentCategory, plannedQuantity: 12, unit: "unidades" },
  { name: "Encendedor largo", category: equipmentCategory, plannedQuantity: 2, unit: "unidades" },
  { name: "Cerillas impermeables", category: equipmentCategory, plannedQuantity: 2, unit: "cajas" },
  { name: "Abrelatas manual", category: equipmentCategory, plannedQuantity: 2, unit: "unidades" },
  { name: "Linterna LED", category: equipmentCategory, plannedQuantity: 2, unit: "unidades" },
  { name: "Pilas AA/AAA", category: equipmentCategory, plannedQuantity: 24, unit: "unidades" },
  { name: "Radio portátil", category: equipmentCategory, plannedQuantity: 1, unit: "unidad" },
  { name: "Powerbank", category: equipmentCategory, plannedQuantity: 2, unit: "unidades" },
  { name: "Bidón de agua", category: equipmentCategory, plannedQuantity: 12, unit: "bidones de 20 L" },
  { name: "Filtro de agua por gravedad", category: equipmentCategory, plannedQuantity: 1, unit: "unidad" },
  { name: "Manta térmica", category: equipmentCategory, plannedQuantity: 4, unit: "unidades" },
  { name: "Botiquín completo", category: equipmentCategory, plannedQuantity: 1, unit: "unidad" },
  { name: "Mascarillas", category: equipmentCategory, plannedQuantity: 20, unit: "unidades" },
  { name: "Guantes de trabajo", category: equipmentCategory, plannedQuantity: 2, unit: "pares" },
  { name: "Extintor", category: equipmentCategory, plannedQuantity: 1, unit: "unidad" },
  { name: "Cubo y bolsas resistentes", category: equipmentCategory, plannedQuantity: 2, unit: "lotes" },
  { name: "Cinta americana", category: equipmentCategory, plannedQuantity: 2, unit: "rollos" },
  { name: "Herramienta multiusos", category: equipmentCategory, plannedQuantity: 1, unit: "unidad" },
];

export const initialCatalog: CatalogItem[] = [...foodCatalog, ...equipmentCatalog];

export function isEquipmentItem(item: { category?: string }) {
  return item.category === equipmentCategory;
}

// Cubre también el equipamiento añadido por el usuario, que no está en el catálogo.
export function isEquipmentPurchase(item: { name: string; category?: string | null }) {
  return item.category === equipmentCategory || isEquipmentName(item.name);
}

export function isEquipmentName(name: string) {
  return equipmentCatalog.some((item) => item.name === name);
}

import survivalFoods from "@/data/survival-foods.json";

export type CalorieSettings = { adult: number; senior: number; teenager: number; child: number; preschool: number; infant: number };
export type HouseholdMember = { id: string; name: string; age: number };
export type MacroTargets = { proteinPct: number; carbsPct: number; fatPct: number };
export type Macros = { protein: number; carbs: number; fat: number };

export const defaultCalorieSettings: CalorieSettings = { adult: 2400, senior: 2200, teenager: 2400, child: 1800, preschool: 1300, infant: 800 };

// Planificación de emergencia basada en 10–12% de proteína y 17–20% de grasa.
// Los hidratos completan la energía restante del plan.
export const defaultMacroTargets: MacroTargets = { proteinPct: 12, carbsPct: 68, fatPct: 20 };

export function ageBand(age: number) { if (age < 2) return "infant" as const; if (age < 6) return "preschool" as const; if (age < 13) return "child" as const; if (age < 18) return "teenager" as const; if (age < 60) return "adult" as const; return "senior" as const; }
export function dailyCaloriesForMember(age: number, settings: CalorieSettings) { return settings[ageBand(age)]; }
export function householdDailyCalories(members: HouseholdMember[], settings: CalorieSettings) { return members.reduce((total, member) => total + dailyCaloriesForMember(member.age, settings), 0); }

export function dailyMacroTargets(dailyCalories: number, targets: MacroTargets = defaultMacroTargets): Macros {
  return {
    protein: dailyCalories * targets.proteinPct / 400,
    carbs: dailyCalories * targets.carbsPct / 400,
    fat: dailyCalories * targets.fatPct / 900,
  };
}

type FoodProfile = (typeof survivalFoods)[number];
const profilesByName = new Map<string, FoodProfile>(survivalFoods.map((food) => [food.name, food]));

export function hasNutritionProfile(name: string) {
  return profilesByName.has(name);
}

export function nutritionUnitLabel(name: string) {
  const profile = profilesByName.get(name);
  if (!profile) return null;
  const unitLabels: Record<string, string> = {
    kg: "kg",
    L: "litro",
    "L/equivalente": "litro equivalente",
    botellas: "botella",
    botes: "bote",
    latas: "lata",
    lotes: "lote",
    paquetes: "paquete",
    tabletas: "tableta",
    unidades: "unidad",
  };
  return `${profile.unitAmount.toLocaleString("es-ES")} ${profile.unitMeasure} por ${unitLabels[profile.unit] ?? profile.unit}`;
}

export function estimatedCalories(name: string, quantity: number) {
  const profile = profilesByName.get(name);
  if (!profile) return 0;
  return profile.nutrition.kcal * profile.unitAmount / 100 * quantity;
}

export function estimatedMacros(name: string, quantity: number): Macros {
  const profile = profilesByName.get(name);
  if (!profile) return { protein: 0, carbs: 0, fat: 0 };
  const unitsOf100 = profile.unitAmount / 100 * quantity;
  return {
    protein: profile.nutrition.protein * unitsOf100,
    carbs: profile.nutrition.carbs * unitsOf100,
    fat: profile.nutrition.fat * unitsOf100,
  };
}

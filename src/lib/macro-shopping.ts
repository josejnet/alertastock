import {
  estimatedCalories,
  estimatedMacros,
  hasNutritionProfile,
} from "@/lib/nutrition";
import { survivalPlan } from "@/lib/catalog";

type PlannedFood = {
  id: string;
  name: string;
  plannedQuantity: number;
  unit: string;
};

type AvailableFood = {
  name: string;
  quantity: number;
};

type NutritionTotals = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
};

export type NutritionMetric = keyof NutritionTotals;

export type MacroShoppingSuggestion = {
  plannedStockId: string;
  name: string;
  quantity: number;
  unit: string;
  metric: NutritionMetric;
  reason: string;
};

export const nutritionMetricLabels: Record<NutritionMetric, string> = {
  calories: "energía",
  protein: "proteína",
  carbs: "hidratos",
  fat: "grasa",
};

const metrics: NutritionMetric[] = ["protein", "carbs", "fat", "calories"];

function nutritionFor(name: string, quantity: number): NutritionTotals {
  const macros = estimatedMacros(name, quantity);
  return {
    calories: estimatedCalories(name, quantity),
    protein: macros.protein,
    carbs: macros.carbs,
    fat: macros.fat,
  };
}

function sumNutrition(items: AvailableFood[]): NutritionTotals {
  return items.reduce(
    (total, item) => {
      const value = nutritionFor(item.name, item.quantity);
      for (const metric of metrics) total[metric] += value[metric];
      return total;
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  );
}

function purchaseStep(unit: string) {
  return unit === "kg" || unit === "L" || unit === "L/equivalente" ? 0.5 : 1;
}

function roundedQuantity(quantity: number, pending: number, unit: string) {
  const step = purchaseStep(unit);
  return Math.min(pending, Math.ceil(quantity / step) * step);
}

export function buildMacroShoppingProposal(
  planned: PlannedFood[],
  available: AvailableFood[],
  maxItems = 6,
): MacroShoppingSuggestion[] {
  const target = sumNutrition(
    planned.map((item) => ({ name: item.name, quantity: item.plannedQuantity })),
  );
  const simulated = sumNutrition(available);
  const availableByName = available.reduce<Map<string, number>>((result, item) => {
    result.set(item.name, (result.get(item.name) ?? 0) + item.quantity);
    return result;
  }, new Map());
  const candidates = planned
    .filter((item) => hasNutritionProfile(item.name))
    .map((item) => ({
      ...item,
      pending: Math.max(
        item.plannedQuantity - (availableByName.get(item.name) ?? 0),
        0,
      ),
      perUnit: nutritionFor(item.name, 1),
    }))
    .filter((item) => item.pending > 0);
  const suggestions: MacroShoppingSuggestion[] = [];

  while (candidates.length && suggestions.length < maxItems) {
    let limitingMetric: NutritionMetric | null = null;
    let lowestCoverage = Number.POSITIVE_INFINITY;
    for (const metric of metrics) {
      if (target[metric] <= 0) continue;
      const coverage = simulated[metric] / target[metric];
      if (coverage < lowestCoverage && coverage < 1) {
        lowestCoverage = coverage;
        limitingMetric = metric;
      }
    }
    if (!limitingMetric) break;

    let bestIndex = -1;
    let bestScore = 0;
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      const primary = candidate.perUnit[limitingMetric] / target[limitingMetric];
      if (primary <= 0) continue;
      const supporting = metrics.reduce((score, metric) => {
        if (metric === limitingMetric || target[metric] <= 0) return score;
        const deficit = Math.max(1 - simulated[metric] / target[metric], 0);
        return score + candidate.perUnit[metric] / target[metric] * deficit;
      }, 0);
      const score = primary + supporting * 0.2;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }
    if (bestIndex < 0) break;

    const candidate = candidates.splice(bestIndex, 1)[0];
    const remainingDeficit = Math.max(
      target[limitingMetric] - simulated[limitingMetric],
      0,
    );
    const targetBlock =
      target[limitingMetric] * (14 / survivalPlan.days);
    const quantity = roundedQuantity(
      Math.min(remainingDeficit, targetBlock) /
        candidate.perUnit[limitingMetric],
      candidate.pending,
      candidate.unit,
    );
    if (quantity <= 0) continue;
    for (const metric of metrics) {
      simulated[metric] += candidate.perUnit[metric] * quantity;
    }
    suggestions.push({
      plannedStockId: candidate.id,
      name: candidate.name,
      quantity,
      unit: candidate.unit,
      metric: limitingMetric,
      reason: `Refuerza ${nutritionMetricLabels[limitingMetric]}`,
    });
  }

  return suggestions;
}

import { z } from "zod";
import { db } from "@/lib/db";
import { idField, nameField, type ActionHandler } from "@/lib/workspace/shared";

const calories = z.coerce.number().int().min(0).max(20_000);
const nutritionValues = z.object({
  adult: calories,
  senior: calories,
  teenager: calories,
  child: calories,
  preschool: calories,
  infant: calories,
});

const saveNutrition: ActionHandler = async (user, body) => {
  const { values } = z.object({ values: nutritionValues }).parse(body);
  return {
    data: await db.nutritionSettings.upsert({
      where: { userId: user.id },
      update: values,
      create: { userId: user.id, ...values },
    }),
  };
};

const createMember: ActionHandler = async (user, body) => {
  const input = z
    .object({
      name: nameField,
      age: z.coerce.number().int().min(0).max(120),
      dailyCalories: calories.default(0),
    })
    .parse(body);
  return {
    data: await db.householdMember.create({ data: { userId: user.id, ...input } }),
    status: 201,
  };
};

const deleteMember: ActionHandler = async (user, body) => {
  const { id } = z.object({ id: idField }).parse(body);
  await db.householdMember.updateMany({
    where: { id, userId: user.id },
    data: { active: false },
  });
  return { data: { ok: true } };
};

export const householdActions = { saveNutrition, createMember, deleteMember };

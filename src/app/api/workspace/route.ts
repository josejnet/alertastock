import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { db } from "@/lib/db";
import { defaultCalorieSettings } from "@/lib/nutrition";
import { duplicateActions } from "@/lib/workspace/duplicates";
import { householdActions } from "@/lib/workspace/household";
import { importActions } from "@/lib/workspace/imports";
import { inventoryActions } from "@/lib/workspace/inventory";
import { packActions } from "@/lib/workspace/packs";
import { planningActions } from "@/lib/workspace/planning";
import {
  currentUser,
  ensureDefaults,
  packInclude,
  RequestError,
  serializeItem,
  serializePack,
  serializePlanned,
  serializeShoppingItem,
  type ActionHandler,
} from "@/lib/workspace/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const actions = new Map<string, ActionHandler>(
  Object.entries({
    ...planningActions,
    ...householdActions,
    ...inventoryActions,
    ...packActions,
    ...importActions,
    ...duplicateActions,
  }),
);

function errorResponse(error: unknown) {
  const reply = (message: string, status: number) =>
    NextResponse.json({ error: message }, { status });
  if (error instanceof Error && error.message === "UNAUTHORIZED")
    return reply("Unauthorized", 401);
  if (error instanceof RequestError) return reply(error.message, error.status);
  if (error instanceof ZodError || error instanceof SyntaxError)
    return reply("Invalid request", 400);
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
    return reply("Conflicting data", 409);
  // La interfaz trata 503 como «sin conexión» y guarda en local, así que solo se
  // usa cuando la base no responde.
  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code.startsWith("P1"))
  )
    return reply("Database unavailable", 503);
  console.error("[workspace]", error);
  return reply("Internal error", 500);
}

export async function GET() {
  try {
    const user = await currentUser();
    await ensureDefaults(user.id);
    const [planned, purchases, packs, members, nutrition, categories, shoppingItems] =
      await Promise.all([
        db.plannedStock.findMany({
          where: { userId: user.id, active: true },
          include: { category: true },
          orderBy: { name: "asc" },
        }),
        db.item.findMany({
          where: { userId: user.id, status: "ACTIVE" },
          include: {
            category: true,
            packItems: {
              include: {
                pack: { select: { id: true, name: true, code: true, location: true } },
              },
            },
          },
          orderBy: { expiresAt: "asc" },
        }),
        db.pack.findMany({
          where: { userId: user.id },
          include: packInclude,
          orderBy: { createdAt: "desc" },
        }),
        db.householdMember.findMany({
          where: { userId: user.id, active: true },
          orderBy: { createdAt: "asc" },
        }),
        db.nutritionSettings.findUnique({ where: { userId: user.id } }),
        db.category.findMany({
          where: { OR: [{ userId: user.id }, { isGlobal: true }] },
          orderBy: { name: "asc" },
        }),
        db.shoppingItem.findMany({
          where: { userId: user.id, completed: false, plannedStock: { active: true } },
          include: { plannedStock: true },
          orderBy: { createdAt: "asc" },
        }),
      ]);
    return NextResponse.json({
      user: { id: user.id, name: user.name, role: user.role },
      planned: planned.map(serializePlanned),
      purchases: purchases.map(serializeItem),
      packs: packs.map(serializePack),
      members,
      nutrition: nutrition ?? { ...defaultCalorieSettings },
      categories,
      shoppingList: shoppingItems.map((item) => ({
        ...serializeShoppingItem(item),
        category: item.plannedStock?.categoryId ?? null,
      })),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await currentUser();
    const body: unknown = await request.json();
    const action =
      body && typeof body === "object" && "action" in body ? String(body.action) : "";
    const handler = actions.get(action);
    if (!handler) throw new RequestError("Unknown action");
    const { data, status = 200 } = await handler(user, body);
    return NextResponse.json(data, { status });
  } catch (error) {
    return errorResponse(error);
  }
}

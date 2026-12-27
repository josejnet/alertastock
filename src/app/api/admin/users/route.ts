import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const userFields = { id: true, name: true, email: true, role: true, status: true, createdAt: true } as const;
const newUser = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().min(1),
  password: z.string().min(8),
});

function failure(error: unknown, message: string, status = 400) {
  if (error instanceof Error && error.message === "UNAUTHORIZED")
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ error: message }, { status });
}

// Un administrador que se suspende a sí mismo perdería el acceso sin vuelta atrás.
async function isSelf(id: string, email: string) {
  return (await db.user.findUnique({ where: { id } }))?.email === email;
}

export async function GET() {
  try {
    await requireAdmin();
    return NextResponse.json(
      await db.user.findMany({ orderBy: { createdAt: "desc" }, select: userFields }),
    );
  } catch (error) {
    return failure(error, "Database unavailable", 503);
  }
}

export async function POST(request: Request) {
  try {
    await requireAdmin();
    const input = newUser.safeParse(await request.json());
    if (!input.success)
      return NextResponse.json(
        { error: "Nombre, email y contraseña de 8 caracteres son obligatorios" },
        { status: 400 },
      );
    const { name, email, password } = input.data;
    const user = await db.user.create({
      data: { email, name, passwordHash: await bcrypt.hash(password, 12), role: "USER" },
      select: userFields,
    });
    return NextResponse.json(user, { status: 201 });
  } catch (error) {
    return failure(error, "No se pudo crear el usuario");
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await requireAdmin();
    const { id, status } = z
      .object({ id: z.string().min(1), status: z.enum(["ACTIVE", "SUSPENDED"]) })
      .parse(await request.json());
    if (status === "SUSPENDED" && (await isSelf(id, admin.email)))
      return NextResponse.json({ error: "No puedes suspender tu propia cuenta" }, { status: 400 });
    return NextResponse.json(
      await db.user.update({ where: { id }, data: { status }, select: userFields }),
    );
  } catch (error) {
    return failure(error, "No se pudo actualizar el usuario");
  }
}

export async function DELETE(request: Request) {
  try {
    const admin = await requireAdmin();
    const { id } = z.object({ id: z.string().min(1) }).parse(await request.json());
    if (await isSelf(id, admin.email))
      return NextResponse.json({ error: "No puedes eliminar tu propia cuenta" }, { status: 400 });
    await db.user.update({ where: { id }, data: { status: "DELETED" } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error, "No se pudo eliminar el usuario");
  }
}

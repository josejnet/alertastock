import { createHash } from "node:crypto";
import { db } from "@/lib/db";

const maxAttempts = 8;
const windowMs = 15 * 60 * 1000;
// Respaldo cuando no hay base de datos o la migración aún no se ha aplicado.
const memory = new Map<string, { count: number; resetAt: number }>();

const hash = (client: string) => createHash("sha256").update(client).digest("hex");

function memoryCount(key: string) {
  const entry = memory.get(key);
  if (!entry) return 0;
  if (entry.resetAt > Date.now()) return entry.count;
  memory.delete(key);
  return 0;
}

export async function isLoginBlocked(client: string) {
  const key = hash(client);
  if (memoryCount(key) >= maxAttempts) return true;
  if (!process.env.DATABASE_URL) return false;
  try {
    const entry = await db.loginAttempt.findUnique({ where: { key } });
    return Boolean(entry && entry.resetAt > new Date() && entry.count >= maxAttempts);
  } catch {
    return false;
  }
}

export async function registerLoginFailure(client: string) {
  const key = hash(client);
  const resetAt = Date.now() + windowMs;
  const count = memoryCount(key) + 1;
  memory.set(key, { count, resetAt: memory.get(key)?.resetAt ?? resetAt });
  if (!process.env.DATABASE_URL) return;
  try {
    await db.loginAttempt.deleteMany({ where: { resetAt: { lte: new Date() } } });
    await db.loginAttempt.upsert({
      where: { key },
      update: { count: { increment: 1 } },
      create: { key, count: 1, resetAt: new Date(resetAt) },
    });
  } catch {
    /* Queda contado en memoria. */
  }
}

export async function clearLoginFailures(client: string) {
  const key = hash(client);
  memory.delete(key);
  if (!process.env.DATABASE_URL) return;
  try {
    await db.loginAttempt.deleteMany({ where: { key } });
  } catch {
    /* Caducará por sí solo. */
  }
}

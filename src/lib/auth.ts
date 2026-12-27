import { cookies } from "next/headers";
import { sessionCookie, verifySessionValue, type Session } from "@/lib/auth-core";
import { db } from "@/lib/db";
export { sessionCookie, verifySessionValue } from "@/lib/auth-core";
export type { Session } from "@/lib/auth-core";

export function sessionEmail(username: string) {
  return username.includes("@") ? username : `${username}@reservaclara.local`;
}

export async function getSession() {
  return verifySessionValue((await cookies()).get(sessionCookie)?.value);
}

export async function requireSession(role?: Session["role"]) {
  const session = await getSession();
  if (!session || (role && session.role !== role)) throw new Error("UNAUTHORIZED");
  return session;
}

// La cookie dura siete días, así que el rol y el estado se contrastan con la base.
export async function requireAdmin() {
  const session = await requireSession("ADMIN");
  const email = sessionEmail(session.username);
  const user = await db.user.findUnique({ where: { email } });
  // El administrador definido por entorno puede no tener fila hasta su primer uso.
  const isEnvAdmin = session.username === (process.env.ADMIN_USER ?? "admin");
  if (user ? user.status !== "ACTIVE" || user.role !== "ADMIN" : !isEnvAdmin)
    throw new Error("UNAUTHORIZED");
  return { email };
}

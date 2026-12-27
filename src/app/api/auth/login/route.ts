import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { createSessionValue, sessionCookie, type Session } from "@/lib/auth-core";
import { db } from "@/lib/db";
import { clearLoginFailures, isLoginBlocked, registerLoginFailure } from "@/lib/login-limit";

export const runtime = "nodejs";

function matches(input: string, expected: string | undefined) {
  if (!expected) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(input), digest(expected));
}

function clientKey(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

async function authenticate(username: string, password: string): Promise<Omit<Session, "createdAt"> | null> {
  if (process.env.DATABASE_URL && username.includes("@")) {
    try {
      const user = await db.user.findUnique({ where: { email: username } });
      if (user?.passwordHash && user.status === "ACTIVE" && (await bcrypt.compare(password, user.passwordHash)))
        return { username: user.email, role: user.role };
    } catch {
      /* Database is optional until Vercel is provisioned. */
    }
  }
  if (username === (process.env.ADMIN_USER ?? "admin") && matches(password, process.env.ADMIN_PASSWORD))
    return { username, role: "ADMIN" };
  if (username === (process.env.JOSE_USER ?? "jose") && matches(password, process.env.JOSE_PASSWORD))
    return { username, role: "USER" };
  return null;
}

export async function POST(request: Request) {
  const client = clientKey(request);
  if (await isLoginBlocked(client))
    return NextResponse.json({ error: "Demasiados intentos. Espera unos minutos." }, { status: 429 });

  const body = await request.json().catch(() => null);
  const account = await authenticate(
    String(body?.username ?? "").toLowerCase(),
    String(body?.password ?? ""),
  );
  if (!account) {
    await registerLoginFailure(client);
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const value = createSessionValue({ ...account, createdAt: Date.now() });
  if (!value) return NextResponse.json({ error: "AUTH_SECRET is not configured" }, { status: 503 });
  await clearLoginFailures(client);
  const response = NextResponse.json({ ok: true, role: account.role });
  response.cookies.set(sessionCookie, value, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return response;
}

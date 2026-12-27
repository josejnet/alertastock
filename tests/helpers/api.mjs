// Ejecuta los Route Handlers reales con Prisma sobre un PostgreSQL embebido.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const root = new URL("../../", import.meta.url);
const cookieJar = new Map();
globalThis.__testCookies = cookieJar;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/headers")
      return {
        url: "data:text/javascript,export const cookies = async () => ({ get: (name) => globalThis.__testCookies.has(name) ? { value: globalThis.__testCookies.get(name) } : undefined });",
        shortCircuit: true,
      };
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) {
      const base = new URL(`src/${specifier.slice(2)}`, root);
      const url = existsSync(fileURLToPath(base)) && specifier.endsWith(".json") ? base.href : `${base.href}.ts`;
      return { url, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith(root.href) && url.endsWith(".json") && !url.includes("node_modules"))
      return {
        format: "module",
        source: `export default ${readFileSync(new URL(url), "utf8")}`,
        shortCircuit: true,
      };
    return next(url, context);
  },
});

function freePort() {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

export async function startApi() {
  const postgres = await PGlite.create();
  const migrations = new URL("prisma/migrations/", root);
  for (const name of readdirSync(migrations).filter((entry) => /^\d/.test(entry)).sort())
    await postgres.exec(readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8"));
  const port = await freePort();
  const server = new PGLiteSocketServer({ db: postgres, port, host: "127.0.0.1" });
  await server.start();

  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?connection_limit=1&pgbouncer=true&sslmode=disable`;
  process.env.AUTH_SECRET = "test-secret";
  process.env.ADMIN_USER = "admin";
  process.env.ADMIN_PASSWORD = "test-admin-password";

  const { db } = await import("@/lib/db");
  const { createSessionValue, sessionCookie } = await import("@/lib/auth-core");
  const workspace = await import("@/app/api/workspace/route");
  const read = async (response) => ({ status: response.status, body: await response.json() });
  const request = (body, headers) =>
    new Request("http://localhost/api", { method: "POST", headers, body: JSON.stringify(body) });

  return {
    db,
    request,
    read,
    signIn(username, role = "USER") {
      cookieJar.set(sessionCookie, createSessionValue({ username, role, createdAt: Date.now() }));
    },
    signOut: () => cookieJar.clear(),
    load: async () => read(await workspace.GET()),
    post: async (action, body = {}) => read(await workspace.POST(request({ action, ...body }))),
    async stop() {
      await db.$disconnect();
      await server.stop();
      await postgres.close();
    },
  };
}

import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();
const foodCatalog = JSON.parse(
  await readFile(new URL("../src/data/survival-foods.json", import.meta.url), "utf8"),
).map((item) => [item.name, item.category, item.plannedQuantity, item.unit]);
const equipmentCatalog = [
  ["Hornillo portátil", "Equipamiento y energía", 1, "unidad"],
  ["Cartuchos de gas para hornillo", "Equipamiento y energía", 12, "unidades"],
  ["Encendedor largo", "Equipamiento y energía", 2, "unidades"],
  ["Cerillas impermeables", "Equipamiento y energía", 2, "cajas"],
  ["Abrelatas manual", "Equipamiento y energía", 2, "unidades"],
  ["Linterna LED", "Equipamiento y energía", 2, "unidades"],
  ["Pilas AA/AAA", "Equipamiento y energía", 24, "unidades"],
  ["Radio portátil", "Equipamiento y energía", 1, "unidad"],
  ["Powerbank", "Equipamiento y energía", 2, "unidades"],
  ["Bidón de agua", "Equipamiento y energía", 12, "bidones de 20 L"],
  ["Filtro de agua por gravedad", "Equipamiento y energía", 1, "unidad"],
  ["Manta térmica", "Equipamiento y energía", 4, "unidades"],
  ["Botiquín completo", "Equipamiento y energía", 1, "unidad"],
  ["Mascarillas", "Equipamiento y energía", 20, "unidades"],
  ["Guantes de trabajo", "Equipamiento y energía", 2, "pares"],
  ["Extintor", "Equipamiento y energía", 1, "unidad"],
  ["Cubo y bolsas resistentes", "Equipamiento y energía", 2, "lotes"],
  ["Cinta americana", "Equipamiento y energía", 2, "rollos"],
  ["Herramienta multiusos", "Equipamiento y energía", 1, "unidad"],
];
const catalog = [...foodCatalog, ...equipmentCatalog];
const slug = (value) => value.trim().toLocaleLowerCase("es");

async function main() {
  if (!process.env.ADMIN_PASSWORD || !process.env.JOSE_PASSWORD) {
    throw new Error("ADMIN_PASSWORD y JOSE_PASSWORD son obligatorias para ejecutar el seed");
  }

  const admin = await db.user.upsert({
    where: { email: "admin@reservaclara.local" },
    update: {},
    create: {
      email: "admin@reservaclara.local",
      name: "Admin",
      role: "ADMIN",
      passwordHash: await bcrypt.hash(process.env.ADMIN_PASSWORD, 12),
    },
  });
  const jose = await db.user.upsert({
    where: { email: "jose@reservaclara.local" },
    update: {},
    create: {
      email: "jose@reservaclara.local",
      name: "Jose",
      role: "USER",
      passwordHash: await bcrypt.hash(process.env.JOSE_PASSWORD, 12),
    },
  });

  for (const user of [admin, jose]) {
    for (const [name, category, quantity, unit] of catalog) {
      const categoryRow = await db.category.upsert({
        where: { userId_slug: { userId: user.id, slug: slug(category) } },
        update: {},
        create: { userId: user.id, name: category, slug: slug(category) },
      });
      await db.plannedStock.upsert({
        where: { userId_normalizedName: { userId: user.id, normalizedName: slug(name) } },
        // Repetir el seed en un despliegue no debe pisar objetivos personalizados.
        update: {},
        create: { userId: user.id, name, normalizedName: slug(name), plannedQuantity: quantity, unit, categoryId: categoryRow.id },
      });
    }
    await db.nutritionSettings.upsert({
      where: { userId: user.id },
      update: {},
      create: { userId: user.id },
    });
  }
}

main().finally(() => db.$disconnect());

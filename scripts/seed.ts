/**
 * Bulk-load synthetic products with one set-based INSERT (fast: ~300k rows in a few seconds).
 *   npm run seed            -> 300000 rows
 *   npm run seed -- 50000   -> custom count
 * Safe to re-run: SKUs are SEED-<n> and existing ones are skipped.
 */
import { prisma } from "../src/db";

async function main() {
  const n = Number(process.argv[2] ?? 300_000);
  if (!Number.isInteger(n) || n < 1) throw new Error("count must be a positive integer");
  const inserted = await prisma.$executeRaw`
    INSERT INTO "Product" ("id","name","description","category","price","currency","sku","createdAt","updatedAt")
    SELECT gen_random_uuid(),
           'Product ' || g,
           'Synthetic product ' || g,
           (ARRAY['Shoes','Apparel','Accessories','Equipment','Kids','Socks','Bags','Hats','Watches','Training'])[1 + g % 10],
           round((random() * 300)::numeric, 2),
           'USD',
           'SEED-' || g,
           now() - (random() * interval '730 days'),
           now()
    FROM generate_series(1, ${n}) g
    ON CONFLICT ("sku") DO NOTHING`;
  await prisma.$executeRaw`ANALYZE "Product"`;
  console.log(`Inserted ${inserted} products`);
}
main().finally(() => prisma.$disconnect());

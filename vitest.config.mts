import { defineConfig } from "vitest/config";

const TEST_DB =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/catalog_test?schema=public";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    // Tests share one database, so run files one at a time.
    fileParallelism: false,
    // Point Prisma at the dedicated test DB; dev data is never touched.
    env: { DATABASE_URL: TEST_DB, CACHE_MAX_AGE_SECONDS: "30" },
    testTimeout: 20_000
  }
});

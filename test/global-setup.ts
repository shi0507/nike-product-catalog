import { execSync } from "node:child_process";

export default function setup() {
  const url =
    process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/catalog_test?schema=public";
  try {
    execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  } catch (e: any) {
    throw new Error(
      `Could not prepare the test database at ${url.replace(/:[^:@/]+@/, ":***@")}.\n` +
        `Start Postgres with \`npm run db:up\` first.\n${e.stderr?.toString() ?? e.message}`
    );
  }
}

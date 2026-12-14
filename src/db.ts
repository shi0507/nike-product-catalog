import { PrismaClient } from "@prisma/client";

// Expected failures (404/409 from P2025/P2002) are mapped to HTTP errors in app.ts,
// so Prisma's own "error" logging would only add noise. Unexpected errors are logged there.
export const prisma = new PrismaClient({ log: ["warn"] });

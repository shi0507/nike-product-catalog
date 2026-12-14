import { app } from "./app";
import { prisma } from "./db";

const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, () => console.log(`Catalog API listening on ${port}`));

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  // stop accepting connections, let in-flight requests finish, then release the DB pool
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

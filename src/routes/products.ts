import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { HttpError } from "../errors";
import { decodeCursor, encodeCursor } from "../pagination";
import { toDto } from "../product";
import { idParamSchema, listQuerySchema, productInputSchema, productPatchSchema, type Sort } from "../schemas";

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

const maxAge = Number(process.env.CACHE_MAX_AGE_SECONDS ?? 30);
/** Reads dominate writes, so let clients/CDNs cache GETs briefly. Express adds a weak ETag automatically. */
function cacheable(res: Response) {
  if (maxAge > 0) res.set("Cache-Control", `public, max-age=${maxAge}, stale-while-revalidate=${maxAge * 2}`);
}

// sort -> [column, direction]. Whitelisted, so interpolating them into SQL is safe.
const SORT_SQL: Record<Sort, { col: string; dir: "ASC" | "DESC" }> = {
  newest: { col: '"createdAt"', dir: "DESC" },
  oldest: { col: '"createdAt"', dir: "ASC" },
  price_asc: { col: '"price"', dir: "ASC" },
  price_desc: { col: '"price"', dir: "DESC" }
};

export const productsRouter = Router();

productsRouter.post(
  "/",
  wrap(async (req, res) => {
    const data = productInputSchema.parse(req.body);
    const product = await prisma.product.create({ data: { ...data, description: data.description ?? null } });
    res.status(201).location(`/products/${product.id}`).json(toDto(product));
  })
);

productsRouter.get(
  "/:id",
  wrap(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) throw new HttpError(404, "Product not found");
    cacheable(res);
    res.json(toDto(product));
  })
);

productsRouter.get(
  "/",
  wrap(async (req, res) => {
    const q = listQuerySchema.parse(req.query);
    const { col, dir } = SORT_SQL[q.sort];
    const isPrice = q.sort === "price_asc" || q.sort === "price_desc";

    const conds: Prisma.Sql[] = [];
    if (q.category) conds.push(Prisma.sql`"category" = ${q.category}`);
    if (q.minPrice !== undefined) conds.push(Prisma.sql`"price" >= ${q.minPrice}::numeric`);
    if (q.maxPrice !== undefined) conds.push(Prisma.sql`"price" <= ${q.maxPrice}::numeric`);
    if (q.cursor) {
      const c = decodeCursor(q.cursor, q.sort);
      // Row-value comparison lets Postgres seek straight into the (sortCol, id) index.
      const op = Prisma.raw(dir === "ASC" ? ">" : "<");
      const val = isPrice ? Prisma.sql`${c.v}::numeric` : Prisma.sql`${c.v}::timestamp`;
      conds.push(Prisma.sql`(${Prisma.raw(col)}, "id") ${op} (${val}, ${c.id}::uuid)`);
    }
    const where = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, " AND ")}` : Prisma.empty;
    const order = Prisma.raw(`ORDER BY ${col} ${dir}, "id" ${dir}`);

    // Fetch one extra row to know whether another page exists, without a COUNT(*).
    const rows = await prisma.$queryRaw<Parameters<typeof toDto>[0][]>`
      SELECT "id", "name", "description", "category", "price", "currency", "sku", "createdAt", "updatedAt"
      FROM "Product" ${where} ${order} LIMIT ${q.limit + 1}`;

    const hasMore = rows.length > q.limit;
    const items = hasMore ? rows.slice(0, q.limit) : rows;
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor({ s: q.sort, v: isPrice ? last.price.toString() : last.createdAt.toISOString(), id: last.id })
        : null;

    cacheable(res);
    res.json({ items: items.map(toDto), page: { limit: q.limit, hasMore, nextCursor } });
  })
);

// Full replacement: every required field must be supplied; omitted optional fields reset to defaults.
productsRouter.put(
  "/:id",
  wrap(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const data = productInputSchema.parse(req.body);
    const product = await prisma.product.update({ where: { id }, data: { ...data, description: data.description ?? null } });
    res.json(toDto(product));
  })
);

// Partial update.
productsRouter.patch(
  "/:id",
  wrap(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    const data = productPatchSchema.parse(req.body);
    const product = await prisma.product.update({ where: { id }, data });
    res.json(toDto(product));
  })
);

productsRouter.delete(
  "/:id",
  wrap(async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    await prisma.product.delete({ where: { id } });
    res.status(204).send();
  })
);

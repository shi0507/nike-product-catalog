import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/db";

const valid = { name: "Running Shoe", category: "Shoes", price: 89.99, sku: "RUN-001" };
const MISSING = "00000000-0000-0000-0000-000000000000";

beforeEach(async () => {
  await prisma.product.deleteMany();
});
afterAll(async () => {
  await prisma.$disconnect();
});

const create = (over: object = {}) => request(app).post("/products").send({ ...valid, ...over });

describe("health", () => {
  it("reports ok when the DB is reachable", async () => {
    const r = await request(app).get("/health");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: "ok" });
  });
});

describe("create", () => {
  it("creates a product, defaults + normalises currency, returns price as a number", async () => {
    const r = await create();
    expect(r.status).toBe(201);
    expect(r.headers.location).toBe(`/products/${r.body.id}`);
    expect(r.body).toMatchObject({ ...valid, currency: "USD", description: null });
    expect((await create({ sku: "X", currency: " eur " })).body.currency).toBe("EUR");
  });

  it.each([
    ["empty name", { name: "" }],
    ["negative price", { price: -1 }],
    ["3 decimal places", { price: 1.005 }],
    ["price overflowing Decimal(12,2)", { price: 1e15 }],
    ["price as string", { price: "10" }],
    ["bad currency", { currency: "dollars" }],
    ["unknown field", { id: MISSING }],
    ["missing category", { category: undefined }]
  ])("400 on %s", async (_n, over) => {
    const r = await create(over);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Invalid request");
  });

  it("400 on malformed JSON (not 500)", async () => {
    const r = await request(app).post("/products").set("Content-Type", "application/json").send("{bad json");
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("Malformed JSON body");
  });

  it("409 on duplicate SKU", async () => {
    await create();
    expect((await create()).status).toBe(409);
  });
});

describe("get", () => {
  it("returns the product with caching headers, and 304 for a matching ETag", async () => {
    const { body } = await create();
    const r = await request(app).get(`/products/${body.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual(body);
    expect(r.headers["cache-control"]).toContain("max-age=30");
    const again = await request(app).get(`/products/${body.id}`).set("If-None-Match", r.headers.etag);
    expect(again.status).toBe(304);
  });
  it("404 for unknown id, 400 for non-UUID id (not 500)", async () => {
    expect((await request(app).get(`/products/${MISSING}`)).status).toBe(404);
    expect((await request(app).get("/products/abc")).status).toBe(400);
  });
  it("404 JSON for unknown routes", async () => {
    const r = await request(app).get("/nope");
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: "Not found" });
  });
});

describe("update", () => {
  it("PATCH changes only the given fields and bumps updatedAt", async () => {
    const { body } = await create();
    await new Promise((r) => setTimeout(r, 5));
    const r = await request(app).patch(`/products/${body.id}`).send({ price: 79.5 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ...valid, price: 79.5, currency: "USD" });
    expect(new Date(r.body.updatedAt).getTime()).toBeGreaterThan(new Date(body.updatedAt).getTime());
  });
  it("PATCH rejects empty body / bad id / unknown product / SKU clash", async () => {
    const { body } = await create();
    const other = (await create({ sku: "OTHER" })).body;
    expect((await request(app).patch(`/products/${body.id}`).send({})).status).toBe(400);
    expect((await request(app).patch("/products/abc").send({ price: 1 })).status).toBe(400);
    expect((await request(app).patch(`/products/${MISSING}`).send({ price: 1 })).status).toBe(404);
    expect((await request(app).patch(`/products/${other.id}`).send({ sku: valid.sku })).status).toBe(409);
  });
  it("PUT replaces the whole resource and requires all required fields", async () => {
    const { body } = await create({ description: "old" });
    const r = await request(app)
      .put(`/products/${body.id}`)
      .send({ name: "New", category: "Apparel", price: 10, sku: "NEW-1" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: "New", category: "Apparel", price: 10, description: null });
    expect((await request(app).put(`/products/${body.id}`).send({ price: 5 })).status).toBe(400);
    expect((await request(app).put(`/products/${MISSING}`).send(valid)).status).toBe(404);
  });
});

describe("delete", () => {
  it("204 then 404; 400 for non-UUID", async () => {
    const { body } = await create();
    expect((await request(app).delete(`/products/${body.id}`)).status).toBe(204);
    expect((await request(app).delete(`/products/${body.id}`)).status).toBe(404);
    expect((await request(app).delete("/products/abc")).status).toBe(400);
  });
});

describe("list: filters", () => {
  beforeEach(async () => {
    await prisma.product.createMany({
      data: [
        { name: "a", category: "Shoes", price: 50, sku: "1" },
        { name: "b", category: "Shoes", price: 100, sku: "2" },
        { name: "c", category: "Shoes", price: 150, sku: "3" },
        { name: "d", category: "Apparel", price: 100, sku: "4" }
      ]
    });
  });
  const skus = (r: request.Response) => r.body.items.map((i: any) => i.sku).sort();

  it("filters by category", async () => {
    expect(skus(await request(app).get("/products?category=Shoes"))).toEqual(["1", "2", "3"]);
  });
  it("filters by inclusive price range", async () => {
    expect(skus(await request(app).get("/products?minPrice=50&maxPrice=100"))).toEqual(["1", "2", "4"]);
  });
  it("combines category and price range", async () => {
    expect(skus(await request(app).get("/products?category=Shoes&minPrice=60&maxPrice=150"))).toEqual(["2", "3"]);
  });
  it("returns an empty page, not an error, when nothing matches", async () => {
    const r = await request(app).get("/products?category=Nope");
    expect(r.body).toMatchObject({ items: [], page: { hasMore: false, nextCursor: null } });
  });
  it.each([
    "minPrice=50&maxPrice=10",
    "minPrice=abc",
    "minPrice=",
    "limit=0",
    "limit=101",
    "sort=bogus",
    "cursor=garbage"
  ])("400 on ?%s", async (qs) => {
    expect((await request(app).get(`/products?${qs}`)).status).toBe(400);
  });
});

describe("list: keyset pagination", () => {
  const N = 57;
  beforeEach(async () => {
    const base = Date.parse("2026-01-01T00:00:00Z");
    await prisma.product.createMany({
      data: Array.from({ length: N }, (_, i) => ({
        name: `p${i}`,
        category: i % 2 ? "Shoes" : "Apparel",
        price: (i % 5) * 10, // lots of duplicate prices -> exercises the id tiebreaker
        sku: `S-${i}`,
        createdAt: new Date(base + (i % 7) * 1000) // lots of duplicate timestamps too
      }))
    });
  });

  async function walk(qs: string, limit = 10) {
    const all: any[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r: request.Response = await request(app).get(`/products?${qs}&limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
      expect(r.status).toBe(200);
      all.push(...r.body.items);
      cursor = r.body.page.nextCursor;
      pages++;
    } while (cursor);
    return { all, pages };
  }

  it.each([
    ["newest", (a: any, b: any) => +new Date(b.createdAt) - +new Date(a.createdAt)],
    ["oldest", (a: any, b: any) => +new Date(a.createdAt) - +new Date(b.createdAt)],
    ["price_asc", (a: any, b: any) => a.price - b.price],
    ["price_desc", (a: any, b: any) => b.price - a.price]
  ])("sort=%s returns every row exactly once, in order", async (sort, cmp) => {
    const { all, pages } = await walk(`sort=${sort}`);
    expect(all).toHaveLength(N);
    expect(new Set(all.map((p) => p.id)).size).toBe(N);
    expect(pages).toBe(Math.ceil(N / 10));
    for (let i = 1; i < all.length; i++) expect(cmp(all[i - 1], all[i])).toBeLessThanOrEqual(0);
  });

  it("pages correctly with filters applied", async () => {
    const { all } = await walk("category=Shoes&minPrice=10&maxPrice=30&sort=price_desc", 4);
    const expected = await prisma.product.count({ where: { category: "Shoes", price: { gte: 10, lte: 30 } } });
    expect(all).toHaveLength(expected);
    expect(new Set(all.map((p) => p.id)).size).toBe(expected);
  });

  it("keeps working when the row the cursor was built from is deleted", async () => {
    const first = await request(app).get("/products?sort=price_asc&limit=10");
    const lastId = first.body.items[9].id;
    await prisma.product.delete({ where: { id: lastId } });
    const next = await request(app).get(`/products?sort=price_asc&limit=10&cursor=${first.body.page.nextCursor}`);
    expect(next.status).toBe(200);
    expect(next.body.items).toHaveLength(10);
    const firstIds = new Set(first.body.items.map((i: any) => i.id));
    expect(next.body.items.some((i: any) => firstIds.has(i.id))).toBe(false);
  });

  it("rejects a cursor replayed under a different sort", async () => {
    const first = await request(app).get("/products?sort=price_asc&limit=5");
    const r = await request(app).get(`/products?sort=newest&cursor=${first.body.page.nextCursor}`);
    expect(r.status).toBe(400);
  });

  it("hasMore is false on an exact-fit last page", async () => {
    await prisma.product.deleteMany({ where: { sku: { in: Array.from({ length: 7 }, (_, i) => `S-${50 + i}`) } } }); // N=50
    const r = await request(app).get("/products?limit=50");
    expect(r.body.items).toHaveLength(50);
    expect(r.body.page).toMatchObject({ hasMore: false, nextCursor: null });
  });
});

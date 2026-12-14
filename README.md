# Product Catalog API

REST backend for an e-commerce product catalog: create / read / update / delete products, and list them with
filtering (category, price range), sorting and pagination. Built for the stated shape of the problem:
**a few hundred thousand products, reads vastly outnumbering writes.**

Stack: TypeScript, Express, Prisma, PostgreSQL 16, zod, vitest + supertest.

## Quick start

```bash
npm install
cp .env.example .env          # defaults match docker-compose
npm run db:up                 # Postgres on :5432 (creates `catalog` and `catalog_test`)
npx prisma migrate deploy     # apply migrations
npm run seed                  # optional: 300k synthetic products (~5 s)
npm run dev                   # http://localhost:3000
npm test                      # 41 tests against the real `catalog_test` database
```

`npm run build && npm start` runs the compiled server. `npm run db:down` stops Postgres.

## API

| Method | Path | Notes |
|---|---|---|
| `POST` | `/products` | Create. `201` + `Location` header. `409` if SKU exists. |
| `GET` | `/products/:id` | Retrieve. `404` if missing, `400` if `:id` is not a UUID. |
| `GET` | `/products` | List / filter / sort / paginate (below). |
| `PUT` | `/products/:id` | Full replacement; all required fields must be sent. |
| `PATCH` | `/products/:id` | Partial update; at least one field. |
| `DELETE` | `/products/:id` | `204`, or `404` if missing. |
| `GET` | `/health` | `200` if the DB answers `SELECT 1`, else `503`. |

Product body:

```json
{ "name": "Running Shoe", "description": "Road running shoe", "category": "Shoes",
  "price": 89.99, "currency": "USD", "sku": "RUN-001" }
```

- `price`: JSON number, `0 … 9,999,999,999.99`, **at most 2 decimals** (`1.005` is rejected, never silently rounded). Stored as `Decimal(12,2)`.
- `currency`: 3-letter code, trimmed and upper-cased (`" eur "` → `EUR`), default `USD`.
- Unknown fields are rejected with `400` rather than silently dropped.

### Listing

```
GET /products?category=Shoes&minPrice=50&maxPrice=100&sort=price_asc&limit=20&cursor=<opaque>
```

| Param | Default | Notes |
|---|---|---|
| `category` | – | exact match (case-sensitive) |
| `minPrice`, `maxPrice` | – | inclusive; `minPrice > maxPrice` → `400` |
| `sort` | `newest` | `newest`, `oldest`, `price_asc`, `price_desc` |
| `limit` | `20` | 1–100 |
| `cursor` | – | the `page.nextCursor` of the previous response |

```json
{ "items": [ … ], "page": { "limit": 20, "hasMore": true, "nextCursor": "eyJzIjoi…" } }
```

Errors are always `{ "error": "...", "details"?: … }`. Clients get `4xx` for their own mistakes
(malformed JSON, bad id, bad cursor, overflowing price); `500` is reserved for genuine server faults.

## Design decisions

**PostgreSQL.** The data is relational and uniform (one entity, fixed fields), the workload is
filter + range + sort, and I want a real `UNIQUE` constraint on SKU to stay correct under concurrent writes.
A few hundred thousand rows fits comfortably on one node; a document store or search engine would add
operational weight without solving a problem we have.

**Keyset (cursor) pagination, not `OFFSET`.** `OFFSET n` makes Postgres walk and discard `n` rows, so deep
pages get slower, and rows shift between pages when data changes. Instead every query is ordered by
`(sortColumn, id)`; `id` is a unique tiebreaker so order is total and deterministic even with many equal
prices or timestamps. The cursor is the sort value + id of the last row, compared with a row-value predicate
(`(price, id) > ($1, $2)`) that Postgres seeks straight into the index with.
- The cursor is **opaque** (base64url) and **bound to the sort it was issued for**; replaying it under another sort is a `400`.
- It stores *values*, not "the id of a row that must still exist", so deleting the last-seen row does not break paging (covered by a test).
- `hasMore` is computed by fetching `limit + 1` rows; there is no `COUNT(*)` (which is a full scan at this size). Trade-off: no `total` and no "jump to page N". That is the usual choice for catalogs/infinite scroll.

**Indexes: one per (filter, sort) combination, no more.** Each is scanned forwards or backwards, so asc and desc share an index:

| Index | Serves |
|---|---|
| `(createdAt, id)` | no filter, `newest` / `oldest` |
| `(price, id)` | price range and/or `price_*` sort without category |
| `(category, createdAt, id)` | category filter + `newest` / `oldest` |
| `(category, price, id)` | category (+ price range) + `price_*` sort |

Four indexes on a read-heavy table is a good trade; the write cost is irrelevant at this write volume.

**Money is `Decimal(12,2)`, never float.** It is exposed as a JSON number (same type clients send) which is
lossless here because values have ≤ 2 decimals and are far below 2^53.

**HTTP caching for the read-heavy workload.** `GET`s send `Cache-Control: public, max-age=30, stale-while-revalidate=60`
(`CACHE_MAX_AGE_SECONDS`, `0` disables) plus Express's automatic `ETag`, so a conditional request returns `304` with no body.
Cost: clients/CDNs may see a product up to ~30 s stale after an update. Note a `304` still runs the DB query (it saves bandwidth, not DB work).

**Validation at the boundary** with zod; unknown fields rejected; the list query is parsed strictly
(`minPrice=` or `minPrice=abc` are `400`, not silently coerced to `0`). The only SQL built by hand (the list query) uses bound
parameters for every user value; the sort column and direction come from a fixed whitelist.

## Measured performance

300,000 seeded products, Postgres 16 in Docker on a laptop, `EXPLAIN ANALYZE` of the exact list queries (first page, `LIMIT 21`):

| Query | Plan | Time |
|---|---|---|
| newest, no filter | backward scan `(createdAt,id)` | 0.15 ms |
| newest, category | backward scan `(category,createdAt,id)` | 0.13 ms |
| price_asc, category + price range | scan `(category,price,id)` | 0.13 ms |
| price_desc, price range only | backward scan `(price,id)` | 0.14 ms |
| deep page (cursor mid-table), either sort | same index, seek | 0.1 ms |
| **newest + narrow price range, no category** | scan `(createdAt,id)`, filtering | **11 ms** (worst case seen) |

Walking the *entire* catalog (3,000 pages of 100) through the HTTP API, the deepest page took 2.9 ms, i.e. cost does not grow with depth.
The 11 ms case: Postgres chooses to read newest-first and discard non-matching prices. It is still fast at this size; if it ever
matters, add `(price, createdAt, id)` or make `category` required for that sort. I measured it rather than adding another index speculatively.

## Testing

`npm test` (vitest + supertest) runs 41 tests against a real Postgres database (`catalog_test`, separate from dev data; migrations are applied automatically).
Covered: CRUD happy paths, every validation failure, malformed JSON, non-UUID ids, `404`/`409`, ETag/`304`,
each filter and combination, and pagination for **all four sorts** with heavily duplicated prices and timestamps
(every row returned exactly once, in order), filtered pagination, deleted-cursor-row, cursor replay under a different sort, and exact-fit last page.
Tests use a real database on purpose: the interesting behaviour (index-backed keyset SQL, constraints) lives there, and mocks would not exercise it.

## Scaling and what I deliberately did not build

At this scale a single Postgres plus the above is enough. When it is not, in order of what I would do:
1. **Read replicas** for `GET`s (the app is stateless, so add instances behind a load balancer). Replica lag interacts with the 30 s cache, which is already tolerated.
2. **CDN / shared cache** in front of `GET /products/:id` using the existing `Cache-Control`/`ETag`.
3. **Redis** for hot product-detail keys, only after measuring hit rate; invalidate on `PUT/PATCH/DELETE`. Skipped now: it adds an invalidation problem to solve a latency problem we do not have (detail reads are a primary-key lookup).
4. **Search engine** (OpenSearch/Elasticsearch) if full-text search or faceted counts are required; relational filtering is the right tool for category + price.

Not included (out of scope for the exercise, would be required in production): authentication/authorization on write
endpoints, rate limiting, request IDs / structured logging / metrics, a category table with FK (currently a free-text string,
so `Shoes` ≠ `shoes`), soft deletes/audit history, bulk import API, optimistic concurrency (`If-Match`) for concurrent edits, CI running `prisma migrate deploy` + tests.

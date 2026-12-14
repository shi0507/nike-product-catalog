import { z } from "zod";

/** Max value that fits Decimal(12,2). */
export const MAX_PRICE = 9_999_999_999.99;

/** A price with at most 2 decimal places (rejects 1.005 instead of silently rounding it). */
const price = z
  .number({ invalid_type_error: "price must be a number" })
  .finite()
  .nonnegative()
  .max(MAX_PRICE)
  .refine((v) => Math.round(v * 100) / 100 === v, "price must have at most 2 decimal places");

const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "currency must be a 3-letter ISO 4217 code");

const productFields = {
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  category: z.string().trim().min(1).max(100),
  price,
  currency: currency.default("USD"),
  sku: z.string().trim().min(1).max(80)
};

/** POST and PUT (full replacement). Unknown fields are rejected, not silently dropped. */
export const productInputSchema = z.object(productFields).strict();

/** PATCH: any subset of fields, at least one. */
export const productPatchSchema = z
  .object({ ...productFields, currency })
  .partial()
  .strict()
  .refine((d) => Object.keys(d).length > 0, "At least one field is required");

export const idParamSchema = z.object({ id: z.string().uuid("id must be a UUID") });

export const SORTS = ["newest", "oldest", "price_asc", "price_desc"] as const;
export type Sort = (typeof SORTS)[number];

// Filter bounds are plain decimal strings so "" / "abc" / "1e9" are rejected rather than coerced.
const priceParam = z
  .string()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, "must be a non-negative number with at most 2 decimals");

export const listQuerySchema = z
  .object({
    category: z.string().trim().min(1).max(100).optional(),
    minPrice: priceParam.optional(),
    maxPrice: priceParam.optional(),
    sort: z.enum(SORTS).default("newest"),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(500).optional()
  })
  .refine((q) => q.minPrice === undefined || q.maxPrice === undefined || Number(q.minPrice) <= Number(q.maxPrice), {
    message: "minPrice cannot exceed maxPrice",
    path: ["minPrice"]
  });
export type ListQuery = z.infer<typeof listQuerySchema>;

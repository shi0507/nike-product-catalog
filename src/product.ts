import type { Prisma } from "@prisma/client";

type ProductRow = {
  id: string;
  name: string;
  description: string | null;
  category: string;
  price: Prisma.Decimal;
  currency: string;
  sku: string;
  createdAt: Date;
  updatedAt: Date;
};

/** Prices are exposed as JSON numbers (same type clients send). Max 2 decimals, < 2^53, so lossless. */
export function toDto(p: ProductRow) {
  return { ...p, price: Number(p.price.toString()) };
}

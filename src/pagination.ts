import { z } from "zod";
import { HttpError } from "./errors";
import type { Sort } from "./schemas";

/**
 * Opaque keyset cursor: the sort key and id of the LAST row of the previous page.
 * Because it carries values (not a pointer to a row), it keeps working if that row
 * is later deleted or updated, unlike an "id of last row" cursor.
 * It is bound to the sort it was issued for, so it can't be replayed under another sort.
 */
const payload = z.object({
  s: z.enum(["newest", "oldest", "price_asc", "price_desc"]),
  v: z.string().min(1).max(40), // price as decimal string, or createdAt as ISO string
  id: z.string().uuid()
});
export type CursorPayload = z.infer<typeof payload>;

export function encodeCursor(c: CursorPayload): string {
  return Buffer.from(JSON.stringify(c)).toString("base64url");
}

export function decodeCursor(raw: string, sort: Sort): CursorPayload {
  const bad = () => new HttpError(400, "Invalid cursor");
  let parsed: CursorPayload;
  try {
    parsed = payload.parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
  } catch {
    throw bad();
  }
  if (parsed.s !== sort) throw new HttpError(400, "Cursor was issued for a different sort");
  const isPrice = sort === "price_asc" || sort === "price_desc";
  if (isPrice ? !/^\d{1,10}(\.\d{1,2})?$/.test(parsed.v) : Number.isNaN(Date.parse(parsed.v))) throw bad();
  return parsed;
}

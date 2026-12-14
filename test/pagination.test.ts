import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor } from "../src/pagination";

const id = "05998764-56dd-45fc-8e39-22c9a07af7f6";

describe("cursor", () => {
  it("round-trips", () => {
    const c = { s: "price_asc" as const, v: "79.5", id };
    expect(decodeCursor(encodeCursor(c), "price_asc")).toEqual(c);
  });
  it("rejects garbage, wrong shape and bad values", () => {
    expect(() => decodeCursor("nope", "newest")).toThrow("Invalid cursor");
    const bad = encodeCursor({ s: "price_asc", v: "1; DROP TABLE x", id });
    expect(() => decodeCursor(bad, "price_asc")).toThrow("Invalid cursor");
    const badDate = encodeCursor({ s: "newest", v: "not-a-date", id });
    expect(() => decodeCursor(badDate, "newest")).toThrow("Invalid cursor");
  });
  it("cannot be replayed under a different sort", () => {
    const c = encodeCursor({ s: "price_asc", v: "10", id });
    expect(() => decodeCursor(c, "newest")).toThrow("different sort");
  });
});

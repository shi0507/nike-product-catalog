import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { HttpError } from "./errors";
import { productsRouter } from "./routes/products";

export const app = express();
app.disable("x-powered-by");
app.use(cors());
app.use(express.json({ limit: "100kb" }));

// Liveness + DB readiness for load balancers / orchestrators.
app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});

app.use("/products", productsRouter);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Central error mapping: clients get 4xx for their mistakes, 500 only for ours.
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError)
    return res.status(400).json({ error: "Invalid request", details: err.flatten() });
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
  // body-parser errors (malformed JSON, payload too large, ...) carry their own 4xx status
  if (typeof err?.status === "number" && err.status >= 400 && err.status < 500)
    return res.status(err.status).json({ error: err.type === "entity.parse.failed" ? "Malformed JSON body" : err.message });
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") return res.status(409).json({ error: "SKU already exists" });
    if (err.code === "P2025") return res.status(404).json({ error: "Product not found" });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

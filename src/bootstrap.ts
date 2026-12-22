import "reflect-metadata";
import { json } from "express";
import type { ServerResponse } from "node:http";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { origins, type AuthRequest } from "./auth/session";

export async function createApi() {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(), {
    abortOnError: false,
    bodyParser: false,
    logger: ["error", "warn"],
  });
  app.enableCors({
    origin: origins(),
    methods: ["GET", "POST"],
    credentials: true,
    exposedHeaders: ["Retry-After"],
  });
  app.setGlobalPrefix("api/v1");
  app.use((req: AuthRequest, res: ServerResponse, next: () => void) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const controller = new AbortController();
    req.catalogSignal = controller.signal;
    res.once("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    next();
  });
  app.use(
    "/api/v1/collections/me/releases",
    json({ limit: "128kb", inflate: false }),
  );
  await app.init();
  return app;
}

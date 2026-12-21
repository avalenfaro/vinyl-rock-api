import "reflect-metadata";
import type { ServerResponse } from "node:http";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import type { ApiRequest } from "./catalog.controller";

export async function createApi() {
  const app = await NestFactory.create(AppModule, new ExpressAdapter(), {
    abortOnError: false,
    bodyParser: false,
    logger: ["error", "warn"],
  });
  const origins =
    process.env.FRONTEND_ORIGINS ??
    "http://localhost:3000,http://127.0.0.1:3000";
  app.enableCors({
    origin: origins
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    methods: ["GET"],
    exposedHeaders: ["Retry-After"],
  });
  app.setGlobalPrefix("api/v1");
  app.use((req: ApiRequest, res: ServerResponse, next: () => void) => {
    res.setHeader("Cache-Control", "no-store");
    const controller = new AbortController();
    req.catalogSignal = controller.signal;
    res.once("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    next();
  });
  await app.init();
  return app;
}

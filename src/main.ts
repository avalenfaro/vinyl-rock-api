import { createApi } from "./bootstrap";

async function start() {
  const app = await createApi();
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port, process.env.HOST ?? "127.0.0.1");
  console.log("Vinyl Rock API", await app.getUrl());
}
void start();

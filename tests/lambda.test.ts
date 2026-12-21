import assert from "node:assert/strict";
import test from "node:test";
import type { APIGatewayProxyEventV2, Context } from "aws-lambda";
import { handler } from "../src/lambda";

test("Lambda procesa eventos HTTP v2 y reutiliza NestJS entre peticiones", async (t) => {
  const origin = "https://vinyl.example";
  process.env.FRONTEND_ORIGINS = origin;
  process.env.DISCOGS_CONSUMER_KEY = "test-key";
  process.env.DISCOGS_CONSUMER_SECRET = "test-secret";
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id: 34, year: 1971 }),
  );
  for (const [path, status] of [
    ["/api/v1/masters/34", 200],
    ["/api/v1/masters/0", 400],
  ] as const) {
    const event = {
      version: "2.0",
      routeKey: "$default",
      rawPath: path,
      rawQueryString: "",
      headers: { host: "api.example", origin },
      requestContext: {
        stage: "$default",
        http: {
          method: "GET",
          path,
          sourceIp: "127.0.0.1",
          protocol: "HTTP/1.1",
        },
      },
      isBase64Encoded: false,
    } as APIGatewayProxyEventV2;
    const result = await handler(event, {} as Context, () => {});
    assert.ok(result && typeof result === "object");
    assert.equal(result.statusCode, status);
    assert.equal(result.headers?.["access-control-allow-origin"], origin);
    if (status === 200)
      assert.deepEqual(JSON.parse(result.body!), { year: 1971 });
  }
  assert.equal(fetchMock.mock.callCount(), 1);
});

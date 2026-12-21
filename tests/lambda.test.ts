import { sessionHeader, account } from "./session";
import assert from "node:assert/strict";
import test from "node:test";
import type { APIGatewayProxyEventV2, Context } from "aws-lambda";
import { handler } from "../src/lambda";

test("Lambda procesa eventos HTTP v2 y reutiliza NestJS entre peticiones", async (t) => {
  const origin = "https://vinyl.example";
  process.env.FRONTEND_ORIGINS = origin;
  process.env.DISCOGS_CONSUMER_KEY = "test-key";
  process.env.DISCOGS_CONSUMER_SECRET = "test-secret";
  const cookie = await sessionHeader();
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
      cookies: [cookie],
      headers: {
        host: "api.example",
        origin,
        "x-vinyl-session": account.scope,
      },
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

test("API Gateway v2 preserva las dos cookies de la autorización y acepta el POST de cierre", async (t) => {
  const origin = "https://vinyl.example";
  const responses = [
    new Response(
      "oauth_token=temp&oauth_token_secret=secret&oauth_callback_confirmed=true",
    ),
    new Response("oauth_token=access&oauth_token_secret=secret"),
    Response.json({ id: 1, username: "persona" }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift()!);
  async function invoke(
    method: string,
    action: string,
    cookies: string[] = [],
    scope = "",
  ) {
    const path = "/api/v1/auth/" + action;
    const event = {
      version: "2.0",
      routeKey: "$default",
      rawPath: path,
      rawQueryString: action.endsWith("/callback")
        ? "oauth_verifier=ok&oauth_token=temp"
        : "",
      cookies,
      headers: { host: "api.example", origin, "x-vinyl-session": scope },
      requestContext: {
        stage: "$default",
        http: { method, path, sourceIp: "127.0.0.1", protocol: "HTTP/1.1" },
      },
      isBase64Encoded: false,
    } as APIGatewayProxyEventV2;
    const result = await handler(event, {} as Context, () => {});
    assert.ok(result && typeof result === "object");
    return result;
  }
  const start = await invoke("POST", "discogs");
  assert.equal(start.statusCode, 303);
  const result = await invoke("GET", "discogs/callback", [
    start.cookies![0].split(";")[0],
  ]);
  assert.equal(result.statusCode, 303);
  assert.equal(result.headers?.location, origin + "/?auth=connected");
  assert.equal(result.cookies?.length, 2);
  const cookies = [
    result.cookies!.find((s) => s.includes("vr_session="))!.split(";")[0],
  ];
  const me = await invoke("GET", "me", cookies);
  assert.equal(me.statusCode, 200);
  const logout = await invoke(
    "POST",
    "logout",
    cookies,
    JSON.parse(me.body!).scope,
  );
  assert.equal(logout.statusCode, 204);
  assert.equal(logout.cookies?.length, 2);
});

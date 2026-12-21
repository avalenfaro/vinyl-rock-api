import { sessionHeader, account } from "./session";
let cookie: string;
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/bootstrap";
import { DiscogsClient } from "../src/discogs/discogs.client";

// Use the real HTTP stack on loopback. Only the outbound Discogs call is mocked.
const http = globalThis.fetch;
let app: Awaited<ReturnType<typeof createApi>>;
let base: string;
before(async () => {
  process.env.FRONTEND_ORIGINS = "http://localhost:3000, https://vinyl.example";
  cookie = await sessionHeader();
  app = await createApi();
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()) + "/api/v1";
});
after(async () => {
  await app?.close();
});
beforeEach(() => {
  process.env.DISCOGS_CONSUMER_KEY = "test-key";
  process.env.DISCOGS_CONSUMER_SECRET = "test-secret";
});
function request(path: string, method = "GET") {
  return http(base + path, {
    method,
    headers: {
      cookie,
      "x-vinyl-session": account.scope,
      Authorization: "not-used",
    },
  });
}

test("NestJS autentica las tres lecturas y entrega solo el contrato del catálogo", async (t) => {
  const upstream = [
    {
      pagination: { page: 2, pages: 2, items: 502 },
      releases: [
        {
          instance_id: 9,
          basic_information: {
            id: 12,
            title: "Primer LP",
            formats: [{ name: "Vinyl" }],
          },
        },
        {
          instance_id: 10,
          basic_information: {
            id: 13,
            title: "Otro",
            formats: [{ name: "CD" }],
          },
        },
      ],
    },
    {
      id: 12,
      title: "Primer LP",
      master_id: 34,
      tracklist: [{ title: "Inicio", duration: "3:10" }],
    },
    { id: 34, year: 1971 },
  ];
  const calls = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      const headers = new Headers(options.headers);
      const auth = headers.get("Authorization")!;
      assert.match(auth, /^OAuth /);
      assert.match(auth, /oauth_token="access-test"/);
      assert.match(auth, /oauth_signature="/);
      assert.doesNotMatch(auth, /access-secret|test-secret/);
      assert.equal(headers.get("Cookie"), null);
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      return Response.json(
        { ...upstream.shift(), hidden: "private" },
        { headers: { "Set-Cookie": "private=1" } },
      );
    },
  );
  const data = [];
  for (const path of [
    "/collections/me?page=2",
    "/editions/12",
    "/masters/34",
  ]) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    assert.doesNotMatch(text, /private|test-secret|test-key|basic_information/);
    data.push(JSON.parse(text));
  }
  assert.deepEqual(
    calls.mock.calls.map((call) => call.arguments[0]),
    [
      "https://api.discogs.com/users/usuario.1/collection/folders/0/releases?page=2&per_page=500&sort=added&sort_order=desc",
      "https://api.discogs.com/releases/12",
      "https://api.discogs.com/masters/34",
    ],
  );
  assert.equal(data[0].received, 2);
  assert.deepEqual(
    data[0].records.map((r: { instanceId: number }) => r.instanceId),
    [9],
  );
  assert.equal(data[1].durationSeconds, 190);
  assert.equal(data[1].masterId, 34);
  assert.deepEqual(data[2], { year: 1971 });
});

test("NestJS rechaza destinos, métodos y parámetros ajenos al catálogo", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async () => new Response());
  for (const path of [
    "/editions/1?callback=test",
    "/masters/0",
    "/collections/me?page=1&page=2",
    "/collections/me?item=2",
    "/collections/me?page=-1",
  ]) {
    assert.equal((await request(path)).status, 400, path);
  }
  assert.equal((await request("/collections/a%2Fb")).status, 404);
  assert.equal((await request("/editions/2", "POST")).status, 404);
  assert.equal(
    (await request("/users/test/collection/folders/1/releases")).status,
    404,
  );
  await assert.rejects(
    new DiscogsClient().get(
      account,
      "//example.org",
      new AbortController().signal,
    ),
  );
  assert.equal(calls.mock.callCount(), 0);
});

test("la API rechaza datos incoherentes y no transmite mensajes privados de Discogs", async (t) => {
  const responses = [
    Response.json({ id: 3, title: "Otro" }),
    new Response("private", { status: 403 }),
    new Response("not json"),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift()!);
  for (const status of [502, 403, 502]) {
    const response = await request("/editions/2");
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private|Otro|not json/);
  }
});

test("un servidor sin secreto avisa al navegador y evita reintentos", async (t) => {
  delete process.env.DISCOGS_CONSUMER_SECRET;
  const blocked = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(),
  );
  const result = await request("/editions/1");
  assert.equal(blocked.mock.callCount(), 0);
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { code: "configuration" });
});

test("permite el origen del frontend y expone Retry-After", async () => {
  const allowed = await http(base + "/masters/0", {
    headers: { origin: "http://localhost:3000" },
  });
  assert.equal(
    allowed.headers.get("access-control-allow-origin"),
    "http://localhost:3000",
  );
  assert.equal(
    allowed.headers.get("access-control-expose-headers"),
    "Retry-After",
  );
  const unknown = await http(base + "/masters/0", {
    headers: { origin: "https://example.invalid" },
  });
  assert.equal(unknown.headers.get("access-control-allow-origin"), null);
});

test("un 429 conserva Retry-After y detiene consultas en la instancia de NestJS", async (t) => {
  const calls = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("private", {
        status: 429,
        headers: { "Retry-After": "36", Authorization: "private" },
      }),
  );
  for (const path of ["/masters/22", "/editions/1"]) {
    const result = await request(path);
    assert.equal(result.status, 429);
    assert.equal(result.headers.get("retry-after"), "36");
    assert.equal(result.headers.get("authorization"), null);
    assert.deepEqual(await result.json(), { code: "rate_limited" });
  }
  assert.equal(calls.mock.callCount(), 1);
});

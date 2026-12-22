import { definitions } from "../src/discogs/collection-fields";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/bootstrap";
import { account, sessionHeader } from "./session";
import { handler } from "../src/lambda";
import type { APIGatewayProxyEventV2, Context } from "aws-lambda";

const origin = "https://vinyl.test";
const path = "/collections/me/releases/101/instances/22/fields";
const root = "https://api.discogs.com/users/usuario.1/collection";
const http = globalThis.fetch;
let api: Awaited<ReturnType<typeof createApi>>;
let base: string, cookie: string;
before(async () => {
  process.env.FRONTEND_ORIGINS = origin;
  process.env.DISCOGS_CONSUMER_KEY = "client";
  process.env.DISCOGS_CONSUMER_SECRET = "secret";
  cookie = await sessionHeader();
  api = await createApi();
  await api.listen(0, "127.0.0.1");
  base = (await api.getUrl()) + "/api/v1";
});
after(async () => api?.close());
const fields = [
  { id: 9, name: "Notes", type: "textarea", public: true },
  { id: 4, name: "Precio", type: "textarea", public: false },
  {
    id: 8,
    name: "Sleeve Condition",
    type: "dropdown",
    options: ["No Cover", "Generic"],
  },
  {
    id: 7,
    name: "Media Condition",
    type: "dropdown",
    options: ["Mint (M)", "Fair (F)"],
  },
];
const changes = [
  {
    id: 7,
    kind: "media",
    previous: "Fair (F)",
    value: "Mint (M)",
    public: false,
  },
  { id: 8, kind: "sleeve", previous: "", value: "No Cover", public: false },
  {
    id: 9,
    kind: "notes",
    previous: "Antes",
    value: "Comprado en Ñuñoa\nSegunda línea  ",
    public: true,
  },
];
const response = {
  pagination: { page: 1, pages: 1, items: 2 },
  releases: [11, 22].map((instance_id) => ({
    id: 101,
    instance_id,
    folder_id: instance_id === 22 ? 14 : 1,
    basic_information: {
      id: 101,
      title: "Autumn",
      formats: [{ name: "Vinyl" }],
    },
    notes: [
      { field_id: 7, value: "Fair (F)" },
      { field_id: 9, value: instance_id === 22 ? "Antes" : "Otra copia" },
    ],
  })),
};
function call(
  route: string,
  body?: unknown,
  override: Record<string, string> = {},
) {
  return http(base + route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      origin,
      cookie,
      "x-vinyl-session": account.scope,
      "content-type": "application/json",
      ...override,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
function mock(t: import("node:test").TestContext, failAt = 0) {
  const writes: { url: string; value: string }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.match(headers.get("Authorization")!, /oauth_token="access-test"/);
    if (init.method === "GET") {
      if (url === root + "/fields") return Response.json({ fields });
      assert.ok(
        url.startsWith(root + "/folders/0/releases?") ||
          url === root + "/releases/101?page=1&per_page=500",
      );
      return Response.json(response);
    }
    assert.equal(init.method, "POST");
    assert.equal(headers.get("Content-Type"), "application/json");
    assert.doesNotMatch(headers.get("Authorization")!, /Comprado|Antes/);
    const value = JSON.parse(String(init.body));
    assert.deepEqual(Object.keys(value), ["value"]);
    writes.push({ url, value: value.value });
    return writes.length === failAt
      ? new Response("datos de error privados", { status: 502 })
      : new Response(null, { status: 204 });
  });
  return writes;
}
test("consulta las notas por copia y las opciones de la cuenta, sin confundir campos personalizados", async (t) => {
  const writes = mock(t);
  const page = await (await call("/collections/me")).json();
  assert.deepEqual(
    page.records.map((item: any) => item.notes[9]),
    ["Otra copia", "Antes"],
  );
  const defs = await (await call("/collections/me/fields")).json();
  assert.deepEqual(
    defs.map((item: any) => item.id),
    [7, 8, 9],
  );
  assert.equal(defs[2].public, true);
  assert.deepEqual(defs[1].options, ["No Cover", "Generic"]);
  assert.deepEqual(writes, []);
});
test("guarda los tres valores solo en la segunda copia y acepta el 204 vacío", async (t) => {
  const writes = mock(t);
  const result = await call(path, { changes });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { saved: [7, 8, 9] });
  assert.deepEqual(
    writes,
    changes.map(({ id, value }) => ({
      url: root + "/folders/14/releases/101/instances/22/fields/" + id,
      value,
    })),
  );
});
test("rechaza origen, cuenta, sesión e identificadores ajenos antes de llamar a Discogs", async (t) => {
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(),
  );
  assert.equal(
    (await call(path, { changes }, { origin: "https://otro.test" })).status,
    403,
  );
  assert.equal((await call(path, { changes }, { cookie: "" })).status, 401);
  assert.equal(
    (await call(path, { changes }, { "x-vinyl-session": "otro" })).status,
    401,
  );
  assert.equal((await call(path, { changes, username: "otro" })).status, 400);
  assert.equal((await call(path + "?username=otra", { changes })).status, 400);
  assert.equal(
    (await call(path, { changes: [changes[0], changes[0]] })).status,
    400,
  );
  assert.equal((await call(path, { changes: [] })).status, 400);
  assert.equal(request.mock.callCount(), 0);
});
test("valida todo antes de escribir y respeta cambios externos y privacidad", async (t) => {
  const writes = mock(t);
  for (const [patch, status] of [
    [{ previous: "Obsoleto" }, 409],
    [{ id: 4 }, 409],
    [{ public: false }, 409],
  ] as const) {
    assert.equal(
      (await call(path, { changes: [changes[0], { ...changes[2], ...patch }] }))
        .status,
      status,
    );
  }
  assert.equal(
    (await call(path, { changes: [{ ...changes[0], value: "No Cover" }] }))
      .status,
    400,
  );
  assert.equal(
    (await call(path.replace("/22/", "/33/"), { changes })).status,
    404,
  );
  assert.deepEqual(writes, []);
});
test("informa los campos ya confirmados si Discogs falla y evita duplicar reintentos", async (t) => {
  const writes = mock(t, 2);
  const result = await call(path, { changes });
  assert.equal(result.status, 502);
  assert.deepEqual(await result.json(), { code: "upstream", saved: [7] });
  assert.equal(writes.length, 2);
  const retry = await call(path, {
    changes: [{ ...changes[2], previous: "viejo", value: "Antes" }],
  });
  assert.deepEqual(await retry.json(), { saved: [9] });
  assert.equal(writes.length, 2);
});
test("API Gateway conserva el JSON de una nota vacía y la sesión en Lambda", async (t) => {
  const writes = mock(t);
  const url = "/api/v1" + path;
  const body = JSON.stringify({ changes: [{ ...changes[2], value: "" }] });
  const event = {
    version: "2.0",
    routeKey: "$default",
    rawPath: url,
    rawQueryString: "",
    cookies: [cookie],
    headers: {
      host: "api.test",
      origin,
      "content-type": "application/json",
      "x-vinyl-session": account.scope,
    },
    body,
    isBase64Encoded: false,
    requestContext: {
      stage: "$default",
      http: {
        method: "POST",
        path: url,
        sourceIp: "127.0.0.1",
        protocol: "HTTP/1.1",
      },
    },
  } as APIGatewayProxyEventV2;
  const result = await handler(event, {} as Context, () => {});
  assert.ok(result && typeof result === "object");
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body!), { saved: [9] });
  assert.equal(writes[0].value, "");
});

test("campos en español, renombrados o ambiguos solo se asignan si la correspondencia es inequívoca", () => {
  const rows = [
    {
      id: 20,
      name: "Estado de la Carátula",
      type: "dropdown",
      options: ["Sin funda", "Con funda"],
      public: false,
    },
    { id: 3, name: "Dirección", type: "textarea" },
    { id: 10, name: "Notas", type: "textarea" },
    { id: 11, name: "Notes", type: "textarea" },
    { id: 2, name: "Media Condition", type: "textarea" },
  ];
  assert.deepEqual(definitions({ fields: rows }), [
    {
      id: 20,
      kind: "sleeve",
      public: false,
      options: ["Sin funda", "Con funda"],
    },
  ]);
});

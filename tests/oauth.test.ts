import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createApi } from "../src/bootstrap";
import { jwtDecrypt, EncryptJWT } from "jose";

const origin = "https://web.example";
const http = globalThis.fetch;
let api: Awaited<ReturnType<typeof createApi>>;
let base: string;
before(async () => {
  process.env.DISCOGS_CONSUMER_KEY = "test-app";
  process.env.DISCOGS_CONSUMER_SECRET = "consumer-secret";
  process.env.FRONTEND_ORIGINS = origin;
  process.env.NODE_ENV = "production";
  process.env.SESSION_SECRET = randomBytes(32).toString("base64url");
  api = await createApi();
  await api.listen(0, "127.0.0.1");
  base = (await api.getUrl()) + "/api/v1";
});
after(async () => api?.close());
function call(
  path: string,
  cookie = "",
  scope = "",
  method = "GET",
  site = origin,
) {
  return http(base + path, {
    method,
    redirect: "manual",
    headers: { cookie, origin: site, "x-vinyl-session": scope },
  });
}
function extract(res: Response, kind: string) {
  const raw = res.headers
    .getSetCookie()
    .find((h) => h.startsWith("__Host-vr_" + kind + "="))!;
  assert.match(raw, /HttpOnly/);
  assert.match(raw, /Secure/);
  assert.match(raw, /SameSite=Lax/);
  assert.doesNotMatch(
    raw,
    /private-secret|private-access|consumer-secret|request-secret/,
  );
  return raw.split(";")[0];
}
const start = () => call("/auth/discogs", "", "", "POST");
const callback = (cookie: string, key: string) =>
  call(
    "/auth/discogs/callback?oauth_token=" + key + "&oauth_verifier=accepted",
    cookie,
  );
const form = (key: string) =>
  new Response(
    "oauth_token=" +
      key +
      "&oauth_token_secret=request-secret&oauth_callback_confirmed=true",
  );

test("ninguna ruta de catálogo admite visitantes, rutas por usuario ni origen de acceso externo", async (t) => {
  const mocked = t.mock.method(globalThis, "fetch", async () => new Response());
  for (const path of [
    "/collections/me",
    "/editions/1",
    "/masters/1",
    "/auth/me",
  ])
    assert.equal((await call(path)).status, 401);
  assert.equal((await call("/collections/otra")).status, 404);
  assert.equal(
    (await call("/auth/discogs", "", "", "POST", "https://other.example"))
      .status,
    403,
  );
  assert.equal(mocked.mock.callCount(), 0);
});

test("rechaza intercambios sin la cookie de inicio, manipulados, duplicados o cancelados", async (t) => {
  const mocked = t.mock.method(globalThis, "fetch", async () =>
    form("temporary"),
  );
  const cookie = extract(await start(), "pending");
  for (const [c, key] of [
    ["", "temporary"],
    [cookie, "other"],
    [cookie + "bad", "temporary"],
    [cookie, "temporary&oauth_token=temporary"],
  ]) {
    const res = await callback(c, key);
    assert.equal(res.status, 303);
    assert.match(res.headers.get("location")!, /auth=expired/);
    assert.equal(extract(res, "pending"), "__Host-vr_pending=");
  }
  const denied = await call("/auth/discogs/callback?denied=temporary", cookie);
  assert.equal(denied.headers.get("location"), origin + "/?auth=denied");
  assert.equal(mocked.mock.callCount(), 1);
});

test("el intercambio OAuth dura 10 minutos y la sesión vence a los 30 días", async (t) => {
  const now = Date.UTC(2026, 0, 1);
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const responses = [
    form("temporary"),
    form("private-access"),
    Response.json({ id: 1, username: "owner" }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift()!);

  const login = await start();
  assert.match(login.headers.getSetCookie()[0], /; Max-Age=600(?:;|$)/);
  const pending = extract(login, "pending");
  const result = await callback(pending, "temporary");
  const cookie = extract(result, "session");
  const header = result.headers
    .getSetCookie()
    .find((h) => h.startsWith(cookie))!;
  assert.match(header, /; Max-Age=2592000(?:;|$)/);
  assert.match(header, /; Path=\/(?:;|$)/);
  assert.doesNotMatch(header, /; Domain=/i);

  t.mock.timers.setTime(now + 10 * 60 * 1000);
  const expired = await callback(pending, "temporary");
  assert.equal(expired.headers.get("location"), "/?auth=expired");
  t.mock.timers.setTime(expiresAt - 1000);
  const me = await call("/auth/me", cookie);
  assert.equal(me.status, 200);
  assert.equal((await me.json()).expiresAt, expiresAt);
  t.mock.timers.setTime(expiresAt);
  assert.equal((await call("/auth/me", cookie)).status, 401);
});

test("dos sesiones independientes solo consultan su propia carpeta, sin exponer tokens", async (t) => {
  const seen: string[] = [];
  let next = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get("authorization")!;
    assert.doesNotMatch(auth, /private-secret|request-secret|consumer-secret/);
    assert.match(auth, /oauth_signature_method="HMAC-SHA1"/);
    assert.match(auth, /oauth_signature="/);
    const token = /oauth_token="([^"]+)"/.exec(auth)?.[1];
    const path = new URL(url).pathname;
    if (path === "/oauth/request_token") {
      assert.equal(init.method, "GET");
      assert.ok(
        auth.includes(
          encodeURIComponent(origin + "/api/v1/auth/discogs/callback"),
        ),
      );
      return form("temp" + ++next);
    }
    if (path === "/oauth/access_token") {
      assert.equal(init.method, "POST");
      assert.match(auth, /oauth_verifier="accepted"/);
      assert.match(token!, /^temp[12]$/);
      return new Response(
        "oauth_token=private-access" +
          token!.slice(-1) +
          "&oauth_token_secret=private-secret",
      );
    }
    const id = Number(token?.slice(-1));
    assert.equal(token, "private-access" + id);
    if (path === "/oauth/identity")
      return Response.json({ id, username: "owner" + id, private: "hidden" });
    assert.equal(path, "/users/owner" + id + "/collection/folders/0/releases");
    seen.push(path);
    return Response.json({
      pagination: { page: 1, pages: 0, items: 0 },
      releases: [],
    });
  });
  async function login(id: number) {
    const login = await start();
    assert.equal(login.status, 303);
    assert.equal(
      login.headers.get("location"),
      "https://www.discogs.com/oauth/authorize?oauth_token=temp" + id,
    );
    const result = await callback(extract(login, "pending"), "temp" + id);
    assert.equal(result.headers.get("location"), origin + "/?auth=connected");
    assert.equal(extract(result, "pending"), "__Host-vr_pending=");
    const cookie = extract(result, "session");
    const me = await call("/auth/me", cookie);
    const user = await me.json();
    assert.deepEqual(Object.keys(user).sort(), [
      "expiresAt",
      "id",
      "scope",
      "username",
    ]);
    assert.equal(user.username, "owner" + id);
    assert.equal(user.id, id);
    return { cookie, scope: user.scope };
  }
  const a = await login(1),
    b = await login(2);
  const path = "/collections/me?page=1";
  assert.equal((await call(path, a.cookie, b.scope)).status, 401);
  assert.equal((await call(path, b.cookie, a.scope)).status, 401);
  assert.equal(
    (await call(path + "&username=owner2", a.cookie, a.scope)).status,
    400,
  );
  assert.equal(
    (await call("/collections/owner2", a.cookie, a.scope)).status,
    404,
  );
  for (const user of [a, b, a])
    assert.equal((await call(path, user.cookie, user.scope)).status, 200);
  assert.deepEqual(
    seen.map((x) => x.split("/")[2]),
    ["owner1", "owner2", "owner1"],
  );
  assert.equal((await call("/auth/me", a.cookie + "bad")).status, 401);
  const secret = Buffer.from(process.env.SESSION_SECRET!, "base64url");
  const { payload } = await jwtDecrypt(a.cookie.split("=")[1], secret);
  const expired = await new EncryptJWT(payload)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setExpirationTime(1)
    .encrypt(secret);
  assert.equal(
    (await call(path, "__Host-vr_session=" + expired, a.scope)).status,
    401,
  );
  assert.equal(
    (
      await call(
        "/auth/logout",
        a.cookie,
        a.scope,
        "POST",
        "https://other.example",
      )
    ).status,
    403,
  );
  const logout = await call("/auth/logout", a.cookie, a.scope, "POST");
  assert.equal(logout.status, 204);
  assert.equal(extract(logout, "session"), "__Host-vr_session=");
});

test("Analytics registra solo la identidad validada en OAuth y distingue los rechazos", async (t) => {
  const logs: Record<string, string>[] = [];
  process.env.ANALYTICS_KEY = randomBytes(32).toString("base64url");
  process.env.ANALYTICS_UNTIL = new Date(Date.now() + 60000).toISOString();
  t.after(() => {
    delete process.env.ANALYTICS_KEY;
    delete process.env.ANALYTICS_UNTIL;
  });
  t.mock.method(console, "info", (line: string) => logs.push(JSON.parse(line)));
  const responses = [
    form("tmp"),
    form("access"),
    Response.json({ id: 8, username: "privateuser" }),
    form("denied"),
    form("other"),
    new Response(null, { status: 500 }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift()!);

  await call("/auth/me");
  await callback("", "invalid");
  assert.equal(logs.length, 0);
  const pending = extract(await start(), "pending");
  const result = await http(
    base + "/auth/discogs/callback?oauth_token=tmp&oauth_verifier=accepted",
    {
      redirect: "manual",
      headers: {
        cookie: pending,
        "cloudfront-viewer-country": "CL",
        "cloudfront-is-desktop-viewer": "true",
      },
    },
  );
  const session = extract(result, "session");
  const me = await call("/auth/me", session);
  assert.equal(me.status, 200);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].country, "CL");
  assert.equal(logs[0].device, "Escritorio");
  assert.doesNotMatch(
    JSON.stringify(logs),
    /privateuser|oauth_verifier|request-secret|__Host-/,
  );

  await call(
    "/auth/discogs/callback?denied=denied",
    extract(await start(), "pending"),
  );
  await callback(extract(await start(), "pending"), "other");
  assert.deepEqual(
    logs.map((l) => l.event),
    ["login_success", "login_denied", "login_failed"],
  );
});

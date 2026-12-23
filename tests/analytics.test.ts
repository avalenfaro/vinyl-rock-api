import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { type TestContext } from "node:test";
import { recordAnalytics } from "../src/auth/analytics";

function capture(t: TestContext) {
  const logs: Record<string, string>[] = [];
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 23) });
  process.env.ANALYTICS_KEY = randomBytes(32).toString("base64url");
  process.env.ANALYTICS_UNTIL = "2027-02-05T00:00:00Z";
  t.mock.method(console, "info", (line: string) => logs.push(JSON.parse(line)));
  return logs;
}

test("agrupa varias sesiones por cuenta y excluye secretos, IP, tokens y coordenadas", (t) => {
  const logs = capture(t);
  const headers = {
    "cloudfront-viewer-country": "CL",
    "cloudfront-viewer-country-region": "BI",
    "cloudfront-viewer-city": "Concepci%C3%B3n",
    "cloudfront-is-tablet-viewer": "true",
    "cloudfront-is-mobile-viewer": "true",
    "cloudfront-viewer-latitude": "-36.82",
    "cloudfront-viewer-address": "192.0.2.4:9000",
    cookie: "secret",
    authorization: "secret",
    "user-agent": "private",
  };
  for (const id of [10, 10, 11])
    recordAnalytics({ event: "login_success", id, headers });
  assert.equal(logs.length, 3);
  assert.match(logs[0].userKey, /^[a-f0-9]{32}$/);
  assert.deepEqual(logs[0], {
    analytics: "vinyl_v1",
    event: "login_success",
    userKey: logs[1].userKey,
    country: "CL",
    subdivision: "BI",
    city: "Concepción",
    device: "Tableta",
  });
  assert.notEqual(logs[0].userKey, logs[2].userKey);
});

test("clasifica dispositivos y descarta cabeceras ausentes o dañadas", (t) => {
  const logs = capture(t);
  for (const kind of ["mobile", "desktop", "smarttv", "unknown"]) {
    recordAnalytics({
      event: "login_success",
      id: 12,
      headers: {
        ["cloudfront-is-" + kind + "-viewer"]: "true",
        "cloudfront-viewer-country": "ES",
        "cloudfront-viewer-city": kind === "mobile" ? "%ZZ" : "Madrid%0Asecret",
        "cloudfront-viewer-country-region": "1234",
      },
    });
  }
  assert.deepEqual(
    logs.map((l) => l.device),
    ["Móvil", "Escritorio", "TV", "Sin datos"],
  );
  assert.ok(
    logs.every((l) => l.city === "Sin datos" && l.subdivision === "Sin datos"),
  );
  recordAnalytics({ event: "login_success", id: 13, headers: {} });
  assert.equal(logs[4].country, "Sin datos");
});

test("limita la actividad diaria y no registra ubicación en visitas o errores", (t) => {
  const logs = capture(t);
  const visit = { event: "session_active", id: 15 } as const;
  recordAnalytics({ event: "login_success", id: 15, headers: {} });
  recordAnalytics(visit);
  assert.equal(logs.length, 1);
  t.mock.timers.tick(86_400_000);
  recordAnalytics(visit);
  recordAnalytics(visit);
  assert.equal(logs.length, 2);
  assert.deepEqual(logs[1], {
    analytics: "vinyl_v1",
    event: "session_active",
    userKey: logs[0].userKey,
  });
  for (const event of ["login_denied", "login_failed"] as const) {
    recordAnalytics({ event });
    assert.deepEqual(logs.at(-1), { analytics: "vinyl_v1", event });
  }
});

test("sin clave independiente o plazo vigente la captura queda apagada", (t) => {
  const logs = capture(t);
  const event = { event: "login_success", id: 17, headers: {} } as const;
  const key = process.env.ANALYTICS_KEY!;
  delete process.env.ANALYTICS_KEY;
  recordAnalytics(event);
  process.env.ANALYTICS_KEY = key;
  process.env.SESSION_SECRET = key;
  recordAnalytics(event);
  delete process.env.SESSION_SECRET;
  delete process.env.ANALYTICS_UNTIL;
  recordAnalytics(event);
  process.env.ANALYTICS_UNTIL = new Date().toISOString();
  recordAnalytics(event);
  assert.equal(logs.length, 0);
});

test("una avería al registrar eventos no interrumpe la sesión", (t) => {
  capture(t);
  t.mock.method(console, "info", () => {
    throw Error("test");
  });
  assert.doesNotThrow(() =>
    recordAnalytics({ event: "session_active", id: 42 }),
  );
});

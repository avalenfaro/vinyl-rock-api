import { createHmac, randomBytes } from "node:crypto";
import OAuth from "oauth-1.0a";
import { CatalogError } from "../catalog";
import type { Credentials } from "./session";

export function signedRequest(
  url: URL,
  signal: AbortSignal,
  token?: Credentials,
  data: Record<string, string> = {},
  body?: { value: string },
) {
  const key = process.env.DISCOGS_CONSUMER_KEY?.trim();
  const secret = process.env.DISCOGS_CONSUMER_SECRET?.trim();
  if (!key || !secret) throw new CatalogError(503, "configuration");
  if (url.origin !== "https://api.discogs.com")
    throw new CatalogError(400, "upstream");
  const method =
    body || url.pathname === "/oauth/access_token" ? "POST" : "GET";
  const client = new OAuth({
    consumer: { key, secret },
    signature_method: "HMAC-SHA1",
    hash_function: (base, signingKey) =>
      createHmac("sha1", signingKey).update(base).digest("base64"),
  });
  client.getNonce = () => randomBytes(18).toString("hex");
  const auth = client.authorize({ url: url.href, method, data }, token);
  return fetch(url.href, {
    method,
    // JSON field values belong in the body, never in the OAuth parameter list.
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...client.toHeader(auth),
      "User-Agent": "VinylRock/1.5.1",
      Accept: url.pathname.endsWith("_token")
        ? "application/x-www-form-urlencoded"
        : "application/json",
    },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  });
}

export async function oauthToken(
  signal: AbortSignal,
  params: { callback: string } | { verifier: string; pending: Credentials },
): Promise<Credentials> {
  const start = "callback" in params;
  const path = start ? "request_token" : "access_token";
  const response = await signedRequest(
    new URL("https://api.discogs.com/oauth/" + path),
    signal,
    start ? undefined : params.pending,
    start
      ? { oauth_callback: params.callback }
      : { oauth_verifier: params.verifier },
  );
  if (!response.ok) throw new Error("Discogs rechazó la autorización");
  const form = new URLSearchParams(await response.text());
  const key = form.get("oauth_token");
  const secret = form.get("oauth_token_secret");
  if (
    !key ||
    !secret ||
    (start && form.get("oauth_callback_confirmed") !== "true")
  )
    throw new Error("Respuesta OAuth incompleta");
  return { key, secret };
}

export async function identity(signal: AbortSignal, token: Credentials) {
  const response = await signedRequest(
    new URL("https://api.discogs.com/oauth/identity"),
    signal,
    token,
  );
  if (!response.ok) throw new Error("No se pudo confirmar la identidad");
  const user = (await response.json()) as { id: number; username: string };
  if (
    !Number.isSafeInteger(user.id) ||
    user.id < 1 ||
    typeof user.username !== "string" ||
    !/^[a-zA-Z0-9_.-]{1,64}$/.test(user.username) ||
    /^\.+$/.test(user.username)
  )
    throw new Error("Identidad inválida");
  return { id: user.id, username: user.username };
}

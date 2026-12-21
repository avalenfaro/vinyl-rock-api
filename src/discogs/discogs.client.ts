import { Injectable } from "@nestjs/common";
import { CatalogError } from "../catalog";

@Injectable()
export class DiscogsClient {
  private blockedUntil = 0;

  async get(path: string, signal: AbortSignal): Promise<unknown> {
    const key = process.env.DISCOGS_CONSUMER_KEY?.trim();
    const secret = process.env.DISCOGS_CONSUMER_SECRET?.trim();
    if (!key || !secret) throw new CatalogError(503, "configuration");

    const url = new URL(path, "https://api.discogs.com");
    if (url.origin !== "https://api.discogs.com")
      throw new CatalogError(400, "upstream");

    signal.throwIfAborted();
    const remaining = this.blockedUntil - Date.now();
    if (remaining > 0)
      throw new CatalogError(
        429,
        "rate_limited",
        String(Math.ceil(remaining / 1000)),
      );

    let response: Response;
    try {
      response = await fetch(url.href, {
        headers: {
          Authorization: `Discogs key=${key}, secret=${secret}`,
          "User-Agent": "VinylRock/1.4.4",
          Accept: "application/json",
        },
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      });
    } catch {
      throw new CatalogError(502, "upstream");
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 429) {
        const retry = response.headers.get("Retry-After") ?? "";
        const now = Date.now();
        const until = /^\d+$/.test(retry)
          ? now + Number(retry) * 1000
          : Date.parse(retry);
        this.blockedUntil = Math.max(
          this.blockedUntil,
          Number.isFinite(until) && until > now ? until : now + 60000,
        );
        throw new CatalogError(
          429,
          "rate_limited",
          String(Math.ceil((this.blockedUntil - now) / 1000)),
        );
      }
      throw new CatalogError(response.status, "upstream");
    }
    try {
      return await response.json();
    } catch {
      throw new CatalogError(502, "invalid_response");
    }
  }
}

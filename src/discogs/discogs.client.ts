import type { Session } from "../auth/session";
import { signedRequest } from "../auth/discogs-oauth";
import { Injectable } from "@nestjs/common";
import { CatalogError } from "../catalog";

@Injectable()
export class DiscogsClient {
  private readonly limits = new Map<string, number>();

  async get(
    account: Session,
    path: string,
    signal: AbortSignal,
  ): Promise<unknown> {
    const url = new URL(path, "https://api.discogs.com");
    if (url.origin !== "https://api.discogs.com")
      throw new CatalogError(400, "upstream");

    signal.throwIfAborted();
    const remaining = (this.limits.get(account.scope) ?? 0) - Date.now();
    if (remaining > 0)
      throw new CatalogError(
        429,
        "rate_limited",
        String(Math.ceil(remaining / 1000)),
      );

    let response: Response;
    try {
      response = await signedRequest(url, signal, account.token);
    } catch (error) {
      if (error instanceof CatalogError) throw error;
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
        for (const [scope, end] of this.limits)
          if (end <= now) this.limits.delete(scope);
        const blockedUntil = Math.max(
          this.limits.get(account.scope) ?? 0,
          Number.isFinite(until) && until > now ? until : now + 60000,
        );
        this.limits.set(account.scope, blockedUntil);
        throw new CatalogError(
          429,
          "rate_limited",
          String(Math.ceil((blockedUntil - now) / 1000)),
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

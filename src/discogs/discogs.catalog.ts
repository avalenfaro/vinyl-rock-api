import type { Session } from "../auth/session";
import { Inject, Injectable } from "@nestjs/common";
import { Catalog } from "../catalog";
import { adaptEdition, adaptMasterYear, adaptPage } from "./adapter";
import { DiscogsClient } from "./discogs.client";

@Injectable()
export class DiscogsCatalog extends Catalog {
  constructor(@Inject(DiscogsClient) private readonly client: DiscogsClient) {
    super();
  }

  async collection(account: Session, page: number, signal: AbortSignal) {
    const params = new URLSearchParams({
      page: String(page),
      per_page: "500",
      sort: "added",
      sort_order: "desc",
    });
    const path = `/users/${encodeURIComponent(account.username)}/collection/folders/0/releases?${params}`;
    return adaptPage(await this.client.get(account, path, signal), page);
  }

  async edition(account: Session, id: number, signal: AbortSignal) {
    return adaptEdition(
      await this.client.get(account, "/releases/" + id, signal),
      id,
    );
  }

  async master(account: Session, id: number, signal: AbortSignal) {
    const raw = await this.client.get(account, "/masters/" + id, signal);
    return { year: adaptMasterYear(raw, id) };
  }
}

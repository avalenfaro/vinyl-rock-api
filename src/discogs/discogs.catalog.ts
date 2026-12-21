import { Inject, Injectable } from "@nestjs/common";
import { Catalog } from "../catalog";
import { adaptEdition, adaptMasterYear, adaptPage } from "./adapter";
import { DiscogsClient } from "./discogs.client";

@Injectable()
export class DiscogsCatalog extends Catalog {
  constructor(@Inject(DiscogsClient) private readonly client: DiscogsClient) {
    super();
  }

  async collection(user: string, page: number, signal: AbortSignal) {
    const params = new URLSearchParams({
      page: String(page),
      per_page: "500",
      sort: "added",
      sort_order: "desc",
    });
    const path = `/users/${encodeURIComponent(user)}/collection/folders/0/releases?${params}`;
    return adaptPage(await this.client.get(path, signal), page);
  }

  async edition(id: number, signal: AbortSignal) {
    return adaptEdition(await this.client.get("/releases/" + id, signal), id);
  }

  async master(id: number, signal: AbortSignal) {
    const raw = await this.client.get("/masters/" + id, signal);
    return { year: adaptMasterYear(raw, id) };
  }
}

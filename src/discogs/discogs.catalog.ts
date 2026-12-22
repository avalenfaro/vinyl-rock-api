import type { Session } from "../auth/session";
import { Inject, Injectable } from "@nestjs/common";
import type { FieldChange } from "../contracts";
import {
  collectionRoot,
  definitions,
  currentCopy,
  checkChanges,
} from "./collection-fields";
import { Catalog, CatalogError } from "../catalog";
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
    const path = collectionRoot(account) + "/folders/0/releases?" + params;
    return adaptPage(await this.client.get(account, path, signal), page);
  }

  async fields(account: Session, signal: AbortSignal) {
    return definitions(
      await this.client.get(
        account,
        collectionRoot(account) + "/fields",
        signal,
      ),
    );
  }

  async edit(
    account: Session,
    release: number,
    instance: number,
    changes: FieldChange[],
    signal: AbortSignal,
  ) {
    const [fields, copy] = await Promise.all([
      this.fields(account, signal),
      currentCopy(this.client, account, release, instance, signal),
    ]);
    checkChanges(fields, changes, copy.notes);
    const path =
      collectionRoot(account) +
      "/folders/" +
      copy.folder +
      "/releases/" +
      release +
      "/instances/" +
      instance +
      "/fields/";
    const saved: number[] = [];
    for (const change of changes) {
      try {
        // A previous attempt may already have reached Discogs before a timeout.
        if ((copy.notes[change.id] ?? "") !== change.value)
          await this.client.updateField(
            account,
            path + change.id,
            change.value,
            signal,
          );
        saved.push(change.id);
      } catch (error) {
        if (error instanceof CatalogError)
          throw new CatalogError(
            error.status,
            error.code,
            error.retryAfter,
            saved,
          );
        throw new CatalogError(502, "upstream", undefined, saved);
      }
    }
    return { saved };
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

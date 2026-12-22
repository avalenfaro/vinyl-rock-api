import { CatalogError } from "../catalog";
import type { CollectionField, FieldKind, FieldChange } from "../contracts";
import { noteValues } from "./adapter";
import type { DiscogsClient } from "./discogs.client";
import type { Session } from "../auth/session";

const names: Record<FieldKind, string[]> = {
  media: [
    "media condition",
    "estado del vinilo",
    "estado del disco",
    "estado del soporte",
  ],
  sleeve: [
    "sleeve condition",
    "estado de la caratula",
    "estado de la funda",
    "estado de la portada",
  ],
  notes: ["notes", "notas", "notas de coleccionista"],
};

function normalized(name: unknown) {
  return typeof name === "string"
    ? name
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
    : "";
}

// Never infer a field's meaning from its position or a default Discogs ID.
export function definitions(raw: unknown): CollectionField[] {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("fields" in raw) ||
    !Array.isArray(raw.fields)
  )
    throw new CatalogError(502, "invalid_response");
  const result: CollectionField[] = [];
  const fields = raw.fields;
  for (const kind of Object.keys(names) as FieldKind[]) {
    const matches = fields.filter((item) =>
      names[kind].includes(normalized(item?.name)),
    );
    if (matches.length !== 1) continue;
    const field = matches[0];
    if (
      !Number.isSafeInteger(field.id) ||
      field.id < 1 ||
      fields.filter((f) => f?.id === field.id).length !== 1
    )
      continue;
    const options: string[] = [];
    if (kind === "notes") {
      if (!["text", "textarea"].includes(field.type)) continue;
    } else {
      if (field.type !== "dropdown" || !Array.isArray(field.options)) continue;
      for (const option of field.options)
        if (
          typeof option === "string" &&
          option.trim() &&
          !options.includes(option)
        )
          options.push(option);
      if (!options.length) continue;
    }
    result.push({ kind, id: field.id, options, public: field.public === true });
  }
  return result;
}

export function collectionRoot(account: Session) {
  return "/users/" + encodeURIComponent(account.username) + "/collection";
}

export async function currentCopy(
  client: DiscogsClient,
  account: Session,
  release: number,
  instance: number,
  signal: AbortSignal,
) {
  const path = collectionRoot(account) + "/releases/" + release;
  for (let page = 1; ; page++) {
    const raw = await client.get(
      account,
      path + "?page=" + page + "&per_page=500",
      signal,
    );
    if (
      !raw ||
      typeof raw !== "object" ||
      !("releases" in raw) ||
      !Array.isArray(raw.releases)
    )
      throw new CatalogError(502, "invalid_response");
    const row = raw.releases.find(
      (item) =>
        item?.instance_id === instance &&
        (item.basic_information?.id ?? item.id) === release,
    );
    if (row) {
      if (!Number.isSafeInteger(row.folder_id) || row.folder_id < 1)
        throw new CatalogError(409, "changed");
      return { folder: row.folder_id as number, notes: noteValues(row.notes) };
    }
    if (
      !("pagination" in raw) ||
      !raw.pagination ||
      typeof raw.pagination !== "object" ||
      !("pages" in raw.pagination) ||
      typeof raw.pagination.pages !== "number" ||
      page >= raw.pagination.pages
    )
      break;
  }
  throw new CatalogError(404, "instance_missing");
}

export function checkChanges(
  fields: CollectionField[],
  changes: FieldChange[],
  notes: Record<number, string>,
) {
  for (const change of changes) {
    const field = fields.find(
      (item) => item.id === change.id && item.kind === change.kind,
    );
    if (!field || field.public !== change.public)
      throw new CatalogError(409, "changed");
    if (
      field.kind !== "notes" &&
      change.value !== "" &&
      !field.options.includes(change.value)
    )
      throw new CatalogError(400, "invalid_field");
    const value = notes[change.id] ?? "";
    if (value !== change.previous && value !== change.value)
      throw new CatalogError(409, "changed");
  }
}

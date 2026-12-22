import { CatalogError } from "./catalog";
import type { FieldChange } from "./contracts";

function invalid(): never {
  throw new CatalogError(400, "invalid_field");
}

export function parseChanges(body: unknown): FieldChange[] {
  if (
    !body ||
    typeof body !== "object" ||
    !("changes" in body) ||
    Object.keys(body).length !== 1
  )
    invalid();
  const changes = body.changes;
  if (!Array.isArray(changes) || !changes.length || changes.length > 3)
    invalid();
  const ids = new Set<number>();
  const kinds = new Set<string>();
  return changes.map((item) => {
    if (!item || typeof item !== "object" || Object.keys(item).length !== 5)
      invalid();
    const { id, kind, value, previous } = item;
    if (
      !Number.isSafeInteger(id) ||
      id < 1 ||
      ids.has(id) ||
      kinds.has(kind) ||
      !["media", "sleeve", "notes"].includes(kind) ||
      typeof item.public !== "boolean" ||
      typeof value !== "string" ||
      typeof previous !== "string" ||
      value === previous
    )
      invalid();
    ids.add(id);
    kinds.add(kind);
    return { id, kind, value, previous, public: item.public };
  });
}

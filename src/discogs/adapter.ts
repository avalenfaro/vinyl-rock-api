import type {
  Album,
  CollectionPage,
  Edition,
  EditionImage,
  Credit,
  Track,
} from "../contracts";
import { trackSeconds } from "../duration";
import { CatalogError } from "../catalog";

function check(value: unknown): asserts value {
  if (!value) throw new CatalogError(502, "invalid_response");
}
function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function list(value: unknown): unknown[] {
  if (value == null) return [];
  check(Array.isArray(value));
  return value;
}
function str(value: unknown) {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}
function strings(value: unknown) {
  return Array.from(new Set(list(value).flatMap((v) => str(v) ?? [])));
}
function integer(value: unknown, min = 1): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= min
  );
}
function image(value: unknown) {
  const url = str(value);
  if (url && /^https:\/\/(?:[a-z0-9-]+\.)*discogs\.com\//i.test(url))
    return url;
}
export function noteValues(raw: unknown): Record<number, string> {
  const notes: Record<number, string> = {};
  if (Array.isArray(raw))
    for (const item of raw) {
      if (integer(item?.field_id) && typeof item.value === "string")
        notes[item.field_id] = item.value;
    }
  return notes;
}
function album(row: unknown): Album[] {
  const entry = object(row);
  const info = object(entry.basic_information);
  const releaseId = info.id ?? entry.id;
  const instanceId = entry.instance_id;
  const title = str(info.title);
  check(
    integer(releaseId) &&
      integer(instanceId) &&
      title &&
      Array.isArray(info.formats),
  );
  const formats = info.formats.map(object);
  const vinyl = formats.filter((f) => str(f.name)?.toLowerCase() === "vinyl");
  if (!vinyl.length) return [];
  const quantities = vinyl.map(({ qty }) =>
    typeof qty === "string" ? Number(qty) : qty,
  );
  const discs = quantities.every((qty) => integer(qty))
    ? quantities.reduce((sum, qty) => sum + qty, 0)
    : undefined;
  const types = vinyl.flatMap((f) => strings(f.descriptions));
  const kind =
    ["LP", "EP", "Maxi-Single", "Single", '12"', '10"', '7"'].find((t) =>
      types.includes(t),
    ) ?? "Vinilo";
  const vinylFormat = discs && discs > 1 ? discs + " × " + kind : kind;
  const labels = list(info.labels).map(object);
  const added = str(entry.date_added);
  return [
    {
      releaseId,
      masterId: integer(info.master_id) ? info.master_id : undefined,
      vinylCount: discs,
      instanceId,
      notes: noteValues(entry.notes),
      title,
      artists: list(info.artists)
        .map(object)
        .flatMap((a) => {
          const name = str(a.name);
          return name ? [{ id: integer(a.id) ? a.id : undefined, name }] : [];
        }),
      year: integer(info.year) ? info.year : undefined,
      genres: strings(info.genres),
      styles: strings(info.styles),
      vinylFormat,
      formats: formats
        .map((f) =>
          [
            Number(f.qty) > 1 ? Number(f.qty) + " ×" : undefined,
            str(f.name),
            ...strings(f.descriptions),
            str(f.text),
          ]
            .filter(Boolean)
            .join(" "),
        )
        .filter(Boolean),
      labels: strings(labels.map((l) => l.name)),
      catalogs: strings(labels.map((l) => l.catno)),
      cover: image(info.cover_image),
      thumb: image(info.thumb),
      added: added && !isNaN(Date.parse(added)) ? added : undefined,
      url: "https://www.discogs.com/release/" + releaseId,
    },
  ];
}
export function adaptPage(raw: unknown, requested: number): CollectionPage {
  const { pagination, releases } = object(raw);
  const { page, pages, items } = object(pagination);
  check(
    integer(page) &&
      page === requested &&
      integer(pages, 0) &&
      integer(items, 0) &&
      Array.isArray(releases),
  );
  check(
    items === 0
      ? !releases.length && pages <= 1
      : page <= pages && releases.length > 0 && items >= releases.length,
  );
  return {
    records: releases.flatMap(album),
    page,
    pages,
    items,
    received: releases.length,
  };
}
function gallery(raw: unknown): EditionImage[] {
  const photos = new Map<string, EditionImage>();
  let primary: string | undefined;
  for (const entry of list(raw)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const photo = object(entry);
    const thumb = image(photo.uri150);
    const url = image(photo.uri) ?? image(photo.resource_url) ?? thumb;
    if (!url) continue;
    if (photo.type === "primary") primary ??= url;
    if (!photos.has(url)) photos.set(url, { url, thumb });
  }
  const first = primary && photos.get(primary);
  if (!first) return [...photos.values()];
  photos.delete(first.url);
  return [first, ...photos.values()];
}
function personnelAndTracks(release: Record<string, unknown>) {
  const credits = new Map<string, Credit>();
  function addCredits(raw: unknown, position?: string) {
    for (const artist of list(raw).map(object)) {
      const name = str(artist.anv) ?? str(artist.name);
      const role = str(artist.role);
      if (!name || !role) continue;
      const key = JSON.stringify([artist.id, name, role]);
      const scope = str(artist.tracks) ?? position;
      const existing = credits.get(key);
      if (!existing)
        credits.set(key, { name, role, tracks: scope ? [scope] : [] });
      else if (
        scope &&
        existing.tracks.length &&
        !existing.tracks.includes(scope)
      )
        existing.tracks.push(scope);
    }
  }
  function readTracks(raw: unknown, parent?: string): Track[] {
    return list(raw)
      .map(object)
      .flatMap((t): Track[] => {
        const title = str(t.title);
        const position = str(t.position);
        const parts = readTracks(t.sub_tracks, position ?? title ?? parent);
        addCredits(t.extraartists, position ?? title ?? parent);
        if (!title) return parts;
        if (t.type_ === "heading") return [{ title, heading: true }, ...parts];
        return [
          {
            title,
            position,
            duration: str(t.duration),
            parts: parts.length ? parts : undefined,
          },
        ];
      });
  }
  addCredits(release.extraartists);
  const tracks = readTracks(release.tracklist);
  return { tracks, credits: [...credits.values()] };
}

export function adaptEdition(raw: unknown, id: number): Edition {
  const r = object(raw);
  check(r.id === id && str(r.title));
  const codes = list(r.identifiers)
    .map(object)
    .flatMap((i) => {
      const value = str(i.value);
      const type = str(i.type);
      return value && type
        ? [{ type, value, description: str(i.description) }]
        : [];
    });
  const personnel = personnelAndTracks(r);
  return {
    country: str(r.country),
    durationSeconds: trackSeconds(personnel.tracks) ?? null,
    masterId: integer(r.master_id) ? r.master_id : undefined,
    released: str(r.released),
    images: gallery(r.images),
    matrices: codes
      .filter((i) => i.type === "Matrix / Runout")
      .map(({ value, description }) => ({ value, description })),
    identifiers: codes.filter((i) => i.type !== "Matrix / Runout"),
    ...personnel,
  };
}

export function adaptMasterYear(raw: unknown, id: number): number | null {
  const master = object(raw);
  check(master.id === id);
  return integer(master.year) ? master.year : null;
}

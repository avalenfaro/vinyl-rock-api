import test from "node:test";
import assert from "node:assert/strict";
import { CatalogError } from "../src/catalog";
import {
  adaptPage,
  adaptEdition,
  adaptMasterYear,
} from "../src/discogs/adapter";

function row(instance_id: number, year: number, format = "Vinyl") {
  return {
    instance_id,
    basic_information: {
      id: year === 1972 ? 1 : 2,
      title: year === 1972 ? "Tést A" : "Test B",
      year,
      genres: [year === 1972 ? "A" : "B"],
      styles: ["Style"],
      formats: [{ name: format }],
      artists: [{ id: 1, name: "Ñandú" }],
      labels: [{ name: "L", catno: "A-1" }],
    },
  };
}
const response = {
  pagination: { page: 1, pages: 2, items: 5 },
  releases: [row(1, 0), row(2, 1972), row(3, 1972), row(4, 1972, "CD")],
};
const { records } = adaptPage(response, 1);

test("conserva las instancias y descarta otros soportes", () => {
  assert.deepEqual(
    records.map((a) => a.instanceId),
    [1, 2, 3],
  );
  assert.equal(records[0].year, undefined);
  assert.equal(records[0].cover, undefined);
});

test("rechaza páginas y fichas inconsistentes y acepta una colección vacía", () => {
  assert.throws(() => adaptPage(response, 2), CatalogError);
  assert.throws(
    () => adaptPage({ ...response, releases: [{}] }, 1),
    CatalogError,
  );
  assert.throws(() => adaptEdition({}, 1), CatalogError);
  assert.equal(
    adaptPage({ pagination: { items: 0, page: 1, pages: 0 }, releases: [] }, 1)
      .records.length,
    0,
  );
});

test("acepta conjuntos con vinilo y evita imágenes de terceros", () => {
  const mixed = row(11, 1984);
  const entry = {
    ...mixed,
    basic_information: {
      ...mixed.basic_information,
      formats: [
        { name: "CD" },
        { name: "Vinyl", qty: 2, descriptions: ["LP"] },
      ],
      cover_image: "https://example.org/cover",
      thumb: "https://i.discogs.com/cover.jpg",
    },
  };
  const result = adaptPage({ ...response, releases: [entry] }, 1).records[0];
  assert.deepEqual(result.formats, ["CD", "2 × Vinyl LP"]);
  assert.equal(result.cover, undefined);
  assert.equal(result.thumb, "https://i.discogs.com/cover.jpg");
});

const release = { id: 42, title: "LP" };

test("la galería prioriza la imagen principal y conserva el orden de las demás sin duplicados", () => {
  const base = "https://i.discogs.com/";
  const images = [
    { type: "secondary", uri: base + "2", uri150: base + "thumb" },
    { type: "primary", resource_url: base + "1" },
    { uri: base + "2" },
    { uri: "https://discogs.com.example.org/3" },
    { uri150: base + "4" },
    null,
  ];
  assert.deepEqual(adaptEdition({ ...release, images }, 42).images, [
    { url: base + "1", thumb: undefined },
    { url: base + "2", thumb: base + "thumb" },
    { url: base + "4", thumb: base + "4" },
  ]);
  assert.deepEqual(adaptEdition(release, 42).images, []);
});

test("asocia los créditos con sus pistas y conserva identificadores y matrices por separado", () => {
  const credit = { id: 1, name: "A", role: "Bass" };
  const edition = adaptEdition(
    {
      ...release,
      extraartists: [{ ...credit, role: "Producer", tracks: "B1, B2" }],
      tracklist: [
        {
          title: "Suite",
          sub_tracks: ["A1", "A2"].map((position) => ({
            position,
            title: position,
            extraartists: [credit],
          })),
        },
      ],
      identifiers: [
        { type: "Matrix / Runout", value: "ABC" },
        { type: "Barcode", value: "1234" },
      ],
      master_id: 9,
      released: "2001-01-12",
    },
    42,
  );
  assert.deepEqual(edition.credits, [
    { name: "A", role: "Producer", tracks: ["B1, B2"] },
    { name: "A", role: "Bass", tracks: ["A1", "A2"] },
  ]);
  assert.equal(edition.tracks[0].parts?.[0].position, "A1");
  assert.equal(edition.identifiers.length, 1);
  assert.equal(edition.identifiers[0].value, "1234");
  assert.equal(edition.matrices[0].value, "ABC");
  assert.equal(edition.masterId, 9);
  assert.equal(edition.released, "2001-01-12");
  assert.equal(adaptMasterYear({ id: 9, year: 1971 }, 9), 1971);
  assert.equal(adaptMasterYear({ id: 9, year: 0 }, 9), null);
  assert.throws(() => adaptMasterYear({ id: 12, year: 1971 }, 9));
  assert.equal(adaptEdition(release, 42).masterId, undefined);
});

test("el formato principal ignora soportes extra y distingue número de vinilos", () => {
  const page = adaptPage(
    {
      pagination: { page: 1, pages: 1, items: 1 },
      releases: [
        {
          instance_id: 1,
          basic_information: {
            id: 1,
            title: "Album",
            formats: [
              { name: "CD", qty: "1" },
              {
                name: "Vinyl",
                qty: "2",
                descriptions: ["LP", "Album", "Stereo"],
              },
            ],
          },
        },
      ],
    },
    1,
  );
  assert.equal(page.records[0].vinylFormat, "2 × LP");
});

test("incluye el máster y cuenta solo los discos de vinilo de cada ejemplar", () => {
  const sample = row(9, 1972);
  function record(master_id: unknown, formats: unknown[]) {
    const releases = [
      {
        ...sample,
        basic_information: { ...sample.basic_information, master_id, formats },
      },
    ];
    return adaptPage({ ...response, releases }, 1).records[0];
  }
  const album = record(123, [
    { name: "CD", qty: "3" },
    { name: "Vinyl", qty: "2", descriptions: ["LP"] },
    { name: "Vinyl", qty: 1 },
  ]);
  assert.equal(album.masterId, 123);
  assert.equal(album.vinylCount, 3);
  assert.equal(album.vinylFormat, "3 × LP");
  for (const value of [undefined, 0, -1, 1.5, true, "invalid"]) {
    const unknown = record(value, [{ name: "Vinyl", qty: value }]);
    assert.equal(unknown.masterId, undefined);
    assert.equal(unknown.vinylCount, undefined);
  }
});

export interface Artist {
  id?: number;
  name: string;
}
export interface Album {
  releaseId: number;
  masterId?: number;
  vinylCount?: number;
  instanceId: number;
  notes?: Record<number, string>;
  title: string;
  artists: Artist[];
  year?: number;
  genres: string[];
  styles: string[];
  formats: string[];
  vinylFormat?: string;
  labels: string[];
  catalogs: string[];
  cover?: string;
  thumb?: string;
  added?: string;
  url: string;
}
export interface CollectionPage {
  records: Album[];
  page: number;
  pages: number;
  items: number;
  received: number;
}
export interface EditionImage {
  url: string;
  thumb?: string;
}
export interface Track {
  title: string;
  position?: string;
  duration?: string;
  heading?: boolean;
  parts?: Track[];
}
export interface Credit {
  name: string;
  role: string;
  tracks: string[];
}
export interface Master {
  year: number | null;
}
export interface Edition {
  durationSeconds: number | null;
  masterId?: number;
  released?: string;
  identifiers: { type: string; description?: string; value: string }[];
  credits: Credit[];
  images: EditionImage[];
  country?: string;
  matrices: { description?: string; value: string }[];
  tracks: Track[];
}

export type FieldKind = "media" | "sleeve" | "notes";
export interface CollectionField {
  id: number;
  kind: FieldKind;
  options: string[];
  public: boolean;
}
export interface FieldChange {
  id: number;
  kind: FieldKind;
  public: boolean;
  previous: string;
  value: string;
}

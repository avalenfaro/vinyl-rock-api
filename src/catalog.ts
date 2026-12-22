import type { Session } from "./auth/session";
import type {
  CollectionField,
  FieldChange,
  CollectionPage,
  Edition,
  Master,
} from "./contracts";

// The HTTP layer only depends on this contract. Future storage providers
// can implement it without exposing vendor data to the browser.
export abstract class Catalog {
  abstract collection(
    account: Session,
    page: number,
    signal: AbortSignal,
  ): Promise<CollectionPage>;
  abstract fields(
    account: Session,
    signal: AbortSignal,
  ): Promise<CollectionField[]>;
  abstract edit(
    account: Session,
    release: number,
    instance: number,
    changes: FieldChange[],
    signal: AbortSignal,
  ): Promise<{ saved: number[] }>;
  abstract edition(
    account: Session,
    id: number,
    signal: AbortSignal,
  ): Promise<Edition>;
  abstract master(
    account: Session,
    id: number,
    signal: AbortSignal,
  ): Promise<Master>;
}

export class CatalogError extends Error {
  constructor(
    readonly status: number,
    readonly code:
      | "configuration"
      | "upstream"
      | "invalid_response"
      | "rate_limited"
      | "invalid_field"
      | "changed"
      | "instance_missing",
    readonly retryAfter?: string,
    readonly saved?: number[],
  ) {
    super(code);
  }
}

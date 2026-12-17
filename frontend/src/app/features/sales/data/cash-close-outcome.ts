import { HttpErrorResponse } from "@angular/common/http";
import { BoundAuthSessionError } from "../../../core/auth/bound-auth-context";
import { CashRegisterResponse } from "./sales.models";

/**
 * COMM-RECOVERY-2 (W1): what the client may conclude from the answer of an administrative cash close.
 * Pure functions: no I/O, no state. The backend guarantees one single OPEN -> CLOSED winner, so nothing here ever
 * authorizes a second attempt: every inconclusive answer leads to a read (`CashRegisterService.getById`), never to a resend.
 */
export type AdministrativeCloseOutcome =
  /** 200 whose body is the requested cash, CLOSED and ADMINISTRATIVE. */
  | { readonly kind: "CONFIRMED"; readonly session: CashRegisterResponse }
  /** The server refused the request before changing anything (validation, own cash, unknown cash). */
  | { readonly kind: "REJECTED"; readonly code: "VALIDATION" | "OWNER_CLOSE_REQUIRED" | "NOT_FOUND" }
  /** The cash was already CLOSED when the request ran: it does not say which request closed it. */
  | { readonly kind: "ALREADY_CLOSED" }
  /** The cash row is locked by another operation (contention). Nothing is asserted about the outcome. */
  | { readonly kind: "CONTENTION" }
  /** 403: the backend denied the operation for this actor. */
  | { readonly kind: "AUTHORIZATION" }
  /** 401 / session or actor changed / bound credential refused: the answer cannot be attributed. */
  | { readonly kind: "SESSION" }
  /** Anything else (transport, 5xx, 408/429, unknown codes, unreadable body): the close may or may not have committed. */
  | { readonly kind: "UNCERTAIN" };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** A 200 is only trusted when it describes the cash that was requested as closed administratively. */
export function classifyAdministrativeCloseSuccess(body: unknown, requestedId: number): AdministrativeCloseOutcome {
  const value = record(body);
  if (!value || value["id"] !== requestedId || value["status"] !== "CLOSED" || value["closeMode"] !== "ADMINISTRATIVE") {
    return { kind: "UNCERTAIN" };
  }
  return { kind: "CONFIRMED", session: value as unknown as CashRegisterResponse };
}

export function classifyAdministrativeCloseFailure(error: unknown): AdministrativeCloseOutcome {
  if (error instanceof BoundAuthSessionError) return { kind: "SESSION" };
  if (!(error instanceof HttpErrorResponse)) return { kind: "UNCERTAIN" };
  switch (error.status) {
    case 401: return { kind: "SESSION" };
    case 403: return { kind: "AUTHORIZATION" };
    case 404: return { kind: "REJECTED", code: "NOT_FOUND" };
    case 400:
    case 422: return { kind: "REJECTED", code: "VALIDATION" };
    case 409: {
      const code = record(error.error)?.["code"];
      if (code === "CASH_REGISTER_OWNER_CLOSE_REQUIRED") return { kind: "REJECTED", code: "OWNER_CLOSE_REQUIRED" };
      if (code === "CASH_REGISTER_ALREADY_CLOSED") return { kind: "ALREADY_CLOSED" };
      if (code === "CASH_REGISTER_BUSY") return { kind: "CONTENTION" };
      return { kind: "UNCERTAIN" };
    }
    default: return { kind: "UNCERTAIN" };
  }
}

export type CashStatusRead =
  | { readonly kind: "OPEN" }
  | { readonly kind: "CLOSED_ADMINISTRATIVE"; readonly byActor: boolean; readonly closedAt: string | null }
  | { readonly kind: "CLOSED_OTHER"; readonly closedAt: string | null }
  | { readonly kind: "INVALID" };

/** Interprets the read that follows an inconclusive answer. `byActor` is shown as a fact of the record, not of a request. */
export function interpretCashStatusRead(body: unknown, requestedId: number, actorId: string | null): CashStatusRead {
  const value = record(body);
  if (!value || value["id"] !== requestedId) return { kind: "INVALID" };
  if (value["status"] === "OPEN") return { kind: "OPEN" };
  if (value["status"] !== "CLOSED") return { kind: "INVALID" };
  const closedAt = typeof value["closedAt"] === "string" ? value["closedAt"] : null;
  return value["closeMode"] === "ADMINISTRATIVE"
    ? { kind: "CLOSED_ADMINISTRATIVE", byActor: !!actorId && value["closedByUserId"] === actorId, closedAt }
    : { kind: "CLOSED_OTHER", closedAt };
}

export const ADMINISTRATIVE_CLOSE_REASON_MIN = 10;
export const ADMINISTRATIVE_CLOSE_REASON_MAX = 400;

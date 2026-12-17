import { describe, expect, it } from "vitest";
import { HttpErrorResponse } from "@angular/common/http";
import { BoundAuthSessionError } from "../../../core/auth/bound-auth-context";
import { classifyOperationFailure, classifyPosOperationState, documentStatusLabel, operationFailureMessage, parsePriceConflict } from "./operation-outcome";

const ID = "00000000-0000-4000-8000-000000000001";
const http = (status: number, error?: unknown) => new HttpErrorResponse({ status, error });
const operation = (extra: Record<string, unknown> = {}) => ({ operationId: ID, origin: "POS", protocolVersion: 1, state: "COMPLETED", saleId: 77,
  cashRegisterSessionId: 7, command: null, ...extra });

describe("COMM-RECOVERY-1 operation outcome classification", () => {
  it("never reads transport, throttling, 5xx, unreadable or unknown answers as a definitive result", () => {
    for (const stage of ["checkout", "convert", "cancel"] as const) {
      for (const status of [0, 400, 404, 408, 422, 429, 500, 502, 503, 504]) {
        expect(classifyOperationFailure(stage, http(status, { code: "OPERATION_CANCELLED", message: "x" })).kind).toBe("UNCERTAIN");
      }
      for (const body of [null, "<html>", 12, [], { message: "x" }, { code: 5 }, { code: "UNKNOWN_CODE" }]) {
        expect(classifyOperationFailure(stage, http(409, body))).toEqual({ kind: "UNCERTAIN", busy: false });
      }
      expect(classifyOperationFailure(stage, new Error("x"))).toEqual({ kind: "UNCERTAIN", busy: false });
      expect(classifyOperationFailure(stage, "text")).toEqual({ kind: "UNCERTAIN", busy: false });
    }
  });
  it("recognises the audited fiscal isolation refusal as not applied without releasing the durable preparation", () => {
    for (const stage of ["checkout", "convert"] as const) {
      const outcome = classifyOperationFailure(stage, http(409, { code: "FISCAL_ISSUANCE_DISABLED" }));
      expect(outcome).toEqual({ kind: "NOT_APPLIED", code: "FISCAL_ISSUANCE_DISABLED" });
      expect(operationFailureMessage(stage, outcome)).toContain("No ejecutable");
      expect(operationFailureMessage(stage, outcome)).toContain("Nota de venta");
    }
    expect(classifyOperationFailure("cancel", http(409, { code: "FISCAL_ISSUANCE_DISABLED" }))).toEqual({ kind: "UNCERTAIN", busy: false });
    expect(classifyOperationFailure("checkout", http(500, { code: "FISCAL_ISSUANCE_DISABLED" }))).toEqual({ kind: "UNCERTAIN", busy: false });
  });
  it("flags OPERATION_BUSY as uncertain and possibly running", () => {
    expect(classifyOperationFailure("checkout", http(409, { code: "OPERATION_BUSY" }))).toEqual({ kind: "UNCERTAIN", busy: true });
    expect(classifyOperationFailure("cancel", http(409, { code: "OPERATION_BUSY" }))).toEqual({ kind: "UNCERTAIN", busy: true });
  });
  it("recognises only the audited coded 409 answers", () => {
    expect(classifyOperationFailure("checkout", http(409, { code: "OPERATION_CONTENT_MISMATCH" }))).toEqual({ kind: "NOT_APPLIED", code: "OPERATION_CONTENT_MISMATCH" });
    expect(classifyOperationFailure("convert", http(409, { code: "OPERATION_PREPARATION_REQUIRED" }))).toEqual({ kind: "NOT_APPLIED", code: "OPERATION_PREPARATION_REQUIRED" });
    expect(classifyOperationFailure("checkout", http(409, { code: "OPERATION_CANCELLED" }))).toEqual({ kind: "NOT_APPLIED", code: "OPERATION_CANCELLED" });
    expect(classifyOperationFailure("checkout", http(409, { code: "OPERATION_RESULT_UNAVAILABLE" }))).toEqual({ kind: "REGISTERED", code: "OPERATION_RESULT_UNAVAILABLE" });
    expect(classifyOperationFailure("checkout", http(409, { code: "OPERATION_ALREADY_COMPLETED" }))).toEqual({ kind: "REGISTERED", code: "OPERATION_ALREADY_COMPLETED" });
    expect(classifyOperationFailure("cancel", http(409, { code: "OPERATION_ALREADY_COMPLETED" }))).toEqual({ kind: "REGISTERED", code: "OPERATION_ALREADY_COMPLETED" });
    expect(classifyOperationFailure("cancel", http(409, { code: "OPERATION_CANCELLED" })).kind).toBe("UNCERTAIN");
    expect(classifyOperationFailure("checkout", http(409, { code: "OPERATION_CASH_UNAVAILABLE" })).kind).toBe("UNCERTAIN");
  });
  it("keeps session failures separate", () => {
    expect(classifyOperationFailure("checkout", new BoundAuthSessionError()).kind).toBe("SESSION");
    expect(classifyOperationFailure("checkout", http(401)).kind).toBe("SESSION");
    expect(classifyOperationFailure("convert", http(403)).kind).toBe("SESSION");
  });
  it("validates the price conflict body before trusting it", () => {
    const good = { code: "PRICE_CONFIRMATION_REQUIRED", confirmedTotal: 10, proposedTotal: null, changes: [{ productId: 3, confirmedUnitPrice: 5, currentUnitPrice: 6 }] };
    expect(classifyOperationFailure("checkout", http(409, good)).kind).toBe("PRICE_REVIEW");
    expect(classifyOperationFailure("checkout", http(409, { ...good, changes: [] })).kind).toBe("PRICE_REVIEW");
    for (const bad of [{ ...good, changes: undefined }, { ...good, changes: "x" }, { ...good, confirmedTotal: "10" }, { ...good, proposedTotal: undefined },
      { ...good, changes: [null] }, { ...good, changes: [{ productId: 1.5, confirmedUnitPrice: 1, currentUnitPrice: 1 }] },
      { ...good, changes: [{ productId: 1, confirmedUnitPrice: NaN, currentUnitPrice: 1 }] }, { code: "PRICE_CONFIRMATION_REQUIRED" }]) {
      expect(classifyOperationFailure("checkout", http(409, bad))).toEqual({ kind: "UNCERTAIN", busy: false });
      expect(parsePriceConflict(bad)).toBeNull();
    }
  });
  it("uses the approved wording per stage without asserting a commercial failure", () => {
    const uncertain = classifyOperationFailure("checkout", http(0));
    expect(operationFailureMessage("checkout", uncertain)).toBe("No se pudo confirmar si la venta se registró. No repitas el cobro. Comprueba el resultado de esta operación.");
    expect(operationFailureMessage("convert", uncertain)).toBe("No se pudo confirmar si la cotización se convirtió en venta. No repitas la conversión ni el cobro. Comprueba el resultado de esta operación.");
    expect(operationFailureMessage("cancel", uncertain)).toContain("No se pudo confirmar si la preparación se canceló.");
    for (const stage of ["checkout", "convert", "cancel"] as const) {
      for (const status of [0, 500, 404, 409]) expect(operationFailureMessage(stage, classifyOperationFailure(stage, http(status)))).not.toMatch(/No se pudo (registrar|convertir)|rechaz/i);
    }
    expect(operationFailureMessage("checkout", classifyOperationFailure("checkout", http(409, { code: "OPERATION_RESULT_UNAVAILABLE" }))))
      .toContain("Esta compra ya se registró, pero su detalle ya no está disponible; no repitas el cobro.");
  });
  it("accepts only a consistent POS operation for the requested identity", () => {
    expect(classifyPosOperationState(operation(), ID)).toEqual({ kind: "COMPLETED", saleId: 77 });
    expect(classifyPosOperationState(operation({ state: "RESULT_UNAVAILABLE", saleId: null }), ID)).toEqual({ kind: "RESULT_UNAVAILABLE" });
    expect(classifyPosOperationState(operation({ state: "CANCELLED", saleId: null }), ID)).toEqual({ kind: "CANCELLED" });
    expect(classifyPosOperationState(operation({ state: "PREPARED", saleId: null, command: { operationId: ID } }), ID)).toEqual({ kind: "PREPARED" });
    for (const bad of [null, undefined, "x", [], operation({ operationId: "00000000-0000-4000-8000-0000000000ff" }), operation({ origin: "QUOTE" }),
      operation({ protocolVersion: 0 }), operation({ state: "RETIRED" }), operation({ saleId: null }), operation({ saleId: 0 }), operation({ saleId: 1.5 }),
      operation({ state: "PREPARED", saleId: 77, command: { operationId: ID } }), operation({ state: "PREPARED", saleId: null, command: null }),
      operation({ state: "PREPARED", saleId: null, command: { operationId: "other" } }), operation({ state: "PREPARED", saleId: null, command: { operationId: ID }, cashRegisterSessionId: null }),
      operation({ state: "CANCELLED", saleId: 77 }), operation({ state: "RESULT_UNAVAILABLE", saleId: 77 })]) {
      expect(classifyPosOperationState(bad, ID)).toEqual({ kind: "INVALID" });
    }
  });
  it("labels document states without implying fiscal validity", () => {
    expect(documentStatusLabel("DRAFT")).toBe("Borrador");
    expect(documentStatusLabel("ACCEPTED")).toBe("Aceptación registrada; validez fiscal no verificada");
    expect(documentStatusLabel("UNKNOWN")).toBeNull();
    expect(documentStatusLabel(null)).toBeNull();
  });
});

import { HttpErrorResponse } from "@angular/common/http";
import { BoundAuthSessionError } from "../../../core/auth/bound-auth-context";

/**
 * COMM-RECOVERY-1: conservative classification of what the client may conclude from an operation answer.
 * Pure functions: no I/O, no state. An HTTP error never proves that a commercial mutation did not happen; the only
 * absence certificate is the separate `OPERATION_PREPARATION_REJECTED/NOT_STORED` body of the prepare stage
 * (`isSalePreparationRejected`), which this module does not touch.
 */
export type OperationStage = "checkout" | "convert" | "cancel";

export interface PriceConflict {
  readonly confirmedTotal: number;
  readonly proposedTotal: number | null;
  readonly changes: ReadonlyArray<{ readonly productId: number; readonly confirmedUnitPrice: number; readonly currentUnitPrice: number }>;
}

export type OperationOutcome =
  | { readonly kind: "SESSION" }
  | { readonly kind: "PRICE_REVIEW"; readonly conflict: PriceConflict }
  | { readonly kind: "NOT_APPLIED"; readonly code: "OPERATION_CONTENT_MISMATCH" | "OPERATION_PREPARATION_REQUIRED" | "OPERATION_CANCELLED" | "FISCAL_ISSUANCE_DISABLED" }
  | { readonly kind: "REGISTERED"; readonly code: "OPERATION_ALREADY_COMPLETED" | "OPERATION_RESULT_UNAVAILABLE" }
  | { readonly kind: "UNCERTAIN"; readonly busy: boolean };

const UNCERTAIN: OperationOutcome = Object.freeze({ kind: "UNCERTAIN", busy: false });
const BUSY: OperationOutcome = Object.freeze({ kind: "UNCERTAIN", busy: true });

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Validates the `PRICE_CONFIRMATION_REQUIRED` body; a malformed body is never trusted as a price review. */
export function parsePriceConflict(body: unknown): PriceConflict | null {
  const value = record(body);
  if (!value || !finite(value["confirmedTotal"]) || !(value["proposedTotal"] === null || finite(value["proposedTotal"]))
      || !Array.isArray(value["changes"])) return null;
  const changes: Array<PriceConflict["changes"][number]> = [];
  for (const raw of value["changes"]) {
    const change = record(raw);
    if (!change || !Number.isSafeInteger(change["productId"]) || !finite(change["confirmedUnitPrice"]) || !finite(change["currentUnitPrice"])) return null;
    changes.push({ productId: change["productId"] as number, confirmedUnitPrice: change["confirmedUnitPrice"], currentUnitPrice: change["currentUnitPrice"] });
  }
  return { confirmedTotal: value["confirmedTotal"], proposedTotal: value["proposedTotal"] as number | null, changes };
}

/**
 * Allowlist of answers whose meaning is established by the backend code and its integration tests
 * (`SaleOperationAdapter`, `SalesApplicationService`, `SaleOperationApplicationService`, `GlobalExceptionHandler`).
 * Everything else, including transport failures, 5xx, 408/429, unreadable bodies, unknown codes and `OPERATION_BUSY`,
 * stays uncertain: the request may have committed or may still be running.
 */
export function classifyOperationFailure(stage: OperationStage, error: unknown): OperationOutcome {
  if (error instanceof BoundAuthSessionError) return { kind: "SESSION" };
  if (!(error instanceof HttpErrorResponse)) return UNCERTAIN;
  if (error.status === 401 || error.status === 403) return { kind: "SESSION" };
  if (error.status !== 409) return UNCERTAIN;
  const body = record(error.error), code = body?.["code"];
  if (typeof code !== "string") return UNCERTAIN;
  if (code === "OPERATION_BUSY") return BUSY;
  if (stage === "cancel") return code === "OPERATION_ALREADY_COMPLETED" ? { kind: "REGISTERED", code } : UNCERTAIN;
  switch (code) {
    case "PRICE_CONFIRMATION_REQUIRED": {
      const conflict = parsePriceConflict(body);
      return conflict ? { kind: "PRICE_REVIEW", conflict } : UNCERTAIN;
    }
    case "OPERATION_CONTENT_MISMATCH":
    case "OPERATION_PREPARATION_REQUIRED":
    case "OPERATION_CANCELLED":
    // COMM-RECOVERY-2: the backend refuses a prepared RECEIPT/INVOICE before the cash lock, sale, stock or fiscal effects.
    case "FISCAL_ISSUANCE_DISABLED":
      return { kind: "NOT_APPLIED", code };
    case "OPERATION_RESULT_UNAVAILABLE":
    case "OPERATION_ALREADY_COMPLETED":
      return { kind: "REGISTERED", code };
    default:
      return UNCERTAIN;
  }
}

const SUBJECT: Record<OperationStage, { unconfirmed: string; repeat: string }> = {
  checkout: { unconfirmed: "No se pudo confirmar si la venta se registró.", repeat: "No repitas el cobro." },
  convert: { unconfirmed: "No se pudo confirmar si la cotización se convirtió en venta.", repeat: "No repitas la conversión ni el cobro." },
  cancel: { unconfirmed: "No se pudo confirmar si la preparación se canceló.", repeat: "No repitas ninguna acción comercial." },
};

export function operationFailureMessage(stage: OperationStage, outcome: OperationOutcome): string {
  const subject = SUBJECT[stage];
  const check = stage === "cancel" ? "Comprueba el resultado de esta operación antes de continuar." : "Comprueba el resultado de esta operación.";
  switch (outcome.kind) {
    case "SESSION":
      return new BoundAuthSessionError().message;
    case "PRICE_REVIEW":
      return "Los precios de la compra cambiaron. Revisa la compra antes de continuar.";
    case "NOT_APPLIED":
      if (outcome.code === "FISCAL_ISSUANCE_DISABLED") {
        return "No ejecutable: la emisión fiscal integrada está deshabilitada y esta preparación no se aplicó. Cancela esta preparación y registra una nueva venta como Nota de venta; emite el comprobante en SUNAT Operaciones en Línea.";
      }
      return outcome.code === "OPERATION_CANCELLED"
        ? "Esta preparación fue cancelada y no puede ejecutarse. Comprueba el estado de esta operación antes de confirmar una compra nueva."
        : outcome.code === "OPERATION_CONTENT_MISMATCH"
          ? `El contenido enviado no coincide con la preparación guardada y esa solicitud no se aplicó. ${subject.repeat} Comprueba el resultado de la operación original.`
          : `No se encontró una preparación compatible para esa solicitud y no se aplicó. ${subject.repeat} ${check}`;
    case "REGISTERED":
      return outcome.code === "OPERATION_RESULT_UNAVAILABLE"
        ? "Esta compra ya se registró, pero su detalle ya no está disponible; no repitas el cobro. Conserva la referencia de la operación."
        : stage === "cancel"
          ? `Esta venta ya se registró y no puede cancelarse como preparación. ${subject.repeat} ${check}`
          : `Esta venta ya se registró. ${subject.repeat} ${check}`;
    case "UNCERTAIN":
      return outcome.busy
        ? `La operación está ocupada y podría estar ejecutándose. ${subject.repeat} ${check}`
        : `${subject.unconfirmed} ${subject.repeat} ${check}`;
  }
}

export type OperationStateOutcome =
  | { readonly kind: "PREPARED" }
  | { readonly kind: "CANCELLED" }
  | { readonly kind: "COMPLETED"; readonly saleId: number }
  | { readonly kind: "RESULT_UNAVAILABLE" }
  | { readonly kind: "INVALID" };

/**
 * Classifies a durable operation read for the POS. The response must be the requested identity, protocol 1, origin POS and
 * internally consistent (a sale only when COMPLETED, a recoverable command only when PREPARED). Anything else is INVALID and
 * must never release the local context.
 */
export function classifyPosOperationState(operation: unknown, expectedOperationId: string): OperationStateOutcome {
  const value = record(operation);
  if (!value || value["operationId"] !== expectedOperationId || value["origin"] !== "POS" || value["protocolVersion"] !== 1) return { kind: "INVALID" };
  const saleId = value["saleId"] ?? null;
  const command = record(value["command"]);
  switch (value["state"]) {
    case "COMPLETED":
      return typeof saleId === "number" && Number.isSafeInteger(saleId) && saleId > 0 ? { kind: "COMPLETED", saleId } : { kind: "INVALID" };
    case "PREPARED":
      return saleId === null && command?.["operationId"] === expectedOperationId
        && Number.isSafeInteger(value["cashRegisterSessionId"]) && (value["cashRegisterSessionId"] as number) > 0 ? { kind: "PREPARED" } : { kind: "INVALID" };
    case "CANCELLED":
      return saleId === null ? { kind: "CANCELLED" } : { kind: "INVALID" };
    case "RESULT_UNAVAILABLE":
      return saleId === null ? { kind: "RESULT_UNAVAILABLE" } : { kind: "INVALID" };
    default:
      return { kind: "INVALID" };
  }
}

/** Local label of a fiscal document state. Only ACCEPTED mentions acceptance and it never states fiscal validity. */
export function documentStatusLabel(status: string | null | undefined): string | null {
  switch (status) {
    case "DRAFT": return "Borrador";
    case "GENERATED": return "Generada";
    case "SIGNED": return "Firmada";
    case "SENT": return "Enviada";
    case "ACCEPTED": return "Aceptación registrada; validez fiscal no verificada";
    case "REJECTED": return "Rechazada";
    case "CANCELLED": return "Cancelada";
    case "ERROR": return "En revisión";
    default: return null;
  }
}

export function operationReference(operationId: string): string {
  return operationId.slice(0, 8);
}

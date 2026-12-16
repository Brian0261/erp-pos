import { DestroyRef, inject, signal } from "@angular/core";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { firstValueFrom } from "rxjs";
import { AuthService } from "../../core/auth/auth.service";
import { createBoundAuthContext } from "../../core/auth/bound-auth-context";
import { environment } from "../../../environments/environment";

type Operation = "PRODUCT_DELETED" | "BILLING_PROFILE_CREATED" | "BILLING_PROFILE_UPDATED"
  | "SESSION_REVOKED" | "SESSIONS_REVOKED";
interface Pending { id: string; operation: Operation; target?: string; targetDigest?: string; }
export interface Proof { actionId: string; currentPassword: string; }
export interface Receipt { operation: Operation; targetDigest: string; affectedCount: number; productId: number | null; }

// Owned by one view. Never store a credential, body, form values or a callback for retry.
export function sensitiveAction(scope: "sessions" | "product" | "profile") {
  const auth = inject(AuthService);
  const http = inject(HttpClient);
  const lifecycle = inject(DestroyRef);
  let owner = auth.getSessionId();
  const actor = auth.getVerifiedActorId();
  const key = "inktoy.pending." + scope + "." + (scope === "sessions" ? actor : auth.getBinding());
  const current = () => !!owner && !lifecycle.destroyed && auth.getSessionId() === owner;
  const context = () => createBoundAuthContext(owner);
  const waiting = signal(false);
  const pending = signal<Pending | null>(null);
  const error = signal("");
  const uncertain = "No pudimos confirmar el resultado. Verifica la operación antes de intentarlo nuevamente.";
  try {
    const stored = sessionStorage.getItem(key);
    if (stored && current()) {
      const p = JSON.parse(stored);
      if (/^[0-9a-f-]{36}$/.test(p.id) && (scope === "sessions"
          ? (p.operation === "SESSION_REVOKED" || p.operation === "SESSIONS_REVOKED")
            && typeof p.targetDigest === "string" && /^[0-9a-f]{64}$/.test(p.targetDigest)
          : typeof p.operation === "string" && typeof p.target === "string")) pending.set(p);
    }
  } catch { error.set("No se pudo comprobar si hay una operación pendiente."); }

  function begin(operation: Operation, target: string): string | null {
    if (!current() || pending() || waiting() || !auth.getVerifiedActorId()) return null;
    try {
      const p = { operation, target, id: crypto.randomUUID() };
      sessionStorage.setItem(key, JSON.stringify(p));
      pending.set(p);
      waiting.set(true);
      error.set("");
      return p.id;
    } catch {
      error.set("No se pudo preparar una referencia para verificar la operación.");
      return null;
    }
  }
  async function beginSession(operation: "SESSION_REVOKED" | "SESSIONS_REVOKED", target: string): Promise<string | null> {
    if (scope !== "sessions" || !current() || pending() || waiting() || !actor) return null;
    waiting.set(true);
    error.set("");
    try {
      const targetDigest = await digestOf(operation, target);
      if (!current()) return null;
      const item = { operation, targetDigest, id: crypto.randomUUID() };
      sessionStorage.setItem(key, JSON.stringify(item));
      pending.set(item);
      return item.id;
    } catch {
      if (current()) {
        waiting.set(false);
        error.set("No se pudo preparar una referencia para verificar la operación.");
      }
      return null;
    }
  }
  function followConfirmedRotation(): boolean {
    if (scope !== "sessions" || lifecycle.destroyed || !actor || auth.getVerifiedActorId() !== actor) return false;
    owner = auth.getSessionId();
    return current();
  }
  function finish() {
    if (!current()) return;
    pending.set(null);
    waiting.set(false);
    error.set("");
    try { sessionStorage.removeItem(key); } catch { /* A stale receipt can only trigger a read. */ }
  }
  function failed(e: unknown) {
    if (!current()) return;
    const httpError = e instanceof HttpErrorResponse ? e : null;
    const status = httpError?.status ?? 0;
    if ((status === 409 && httpError?.error?.code === "ACTION_ID_CONFLICT")
        || ((status === 0 || status >= 500) && httpError?.headers.get("X-Inktoy-Auth-Outcome") !== "not-applied")) {
      waiting.set(false);
      error.set(uncertain);
      return;
    }
    finish();
    const seconds = Number(httpError?.headers.get("Retry-After"));
    error.set(httpError?.error?.code === "PASSWORD_FACTOR_SUSPENDED"
      ? "La contraseña requiere restablecimiento. Contacta al responsable."
      : status === 422 && httpError?.error?.code === "SENSITIVE_VERIFICATION_FAILED"
      ? "No pudimos verificar tu contraseña. Inténtalo de nuevo."
      : status === 429 ? "Demasiados intentos. " + (seconds > 0 ? "Espera " + seconds + " segundos." : "Inténtalo más tarde.")
      : status === 403 ? "Tu cuenta ya no tiene permiso para esta acción."
      : status >= 500 ? "El servicio no está disponible. Inténtalo más tarde."
      : "No se aplicó el cambio. Actualiza los datos antes de continuar.");
  }
  async function verify(): Promise<Receipt | null> {
    const item = pending();
    if (!current() || !item || waiting() || !auth.getVerifiedActorId()) return null;
    waiting.set(true);
    try {
      const digest = item.targetDigest ?? await digestOf(item.operation, item.target ?? "");
      if (!current()) return null;
      const result = await firstValueFrom(http.get<Receipt>(
        environment.apiUrl + "/auth/sensitive-actions/" + item.id,
        { context: context(), params: { operation: item.operation, targetDigest: digest } },
      ));
      if (!current() || result.operation !== item.operation || result.targetDigest !== digest
          || !(result.affectedCount > 0) || (item.operation === "PRODUCT_DELETED" && String(result.productId) !== item.target)) {
        return null;
      }
      finish();
      return result;
    } catch {
      if (current()) error.set("Todavía no hay confirmación suficiente. Conserva la referencia y vuelve a verificar.");
      return null;
    } finally {
      if (current()) waiting.set(false);
    }
  }
  return { current, context, begin, beginSession, followConfirmedRotation, finish, failed, verify, pending, waiting, error };
}

async function digestOf(operation: Operation, target: string): Promise<string> {
  const bytes = new TextEncoder().encode(operation + ":" + target);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map(value => value.toString(16).padStart(2, "0")).join("");
}

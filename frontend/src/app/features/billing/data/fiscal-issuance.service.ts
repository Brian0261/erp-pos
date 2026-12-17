import { HttpClient } from "@angular/common/http";
import { Injectable, computed, inject, signal } from "@angular/core";
import { Observable, Subscription, catchError, map, of, tap, timeout } from "rxjs";

import { environment } from "../../../../environments/environment";

/**
 * COMM-RECOVERY-2: integrated fiscal issuance capability published by the backend (`GET /billing/issuance-status`).
 * Only `local` and `qa` deployments simulate it; preproduction/production never issue from InkToy (the owner issues
 * boletas/facturas manually in SUNAT Operaciones en Línea). The backend refuses every fiscal mutation by itself: this
 * state only decides what the screens offer.
 */
export type FiscalIssuanceMode = "SIMULATION" | "DISABLED";
export type FiscalIssuanceState = FiscalIssuanceMode | "UNKNOWN";

export const FISCAL_ISSUANCE_DISABLED_NOTICE =
  "La emisión electrónica integrada está deshabilitada. Emite tus comprobantes en SUNAT Operaciones en Línea.";

/** Shown on the fiscal configuration screens (series, tax profile): configuring them never enables issuance. */
export const FISCAL_CONFIGURATION_NOTICE =
  "La emisión electrónica integrada está deshabilitada o no se pudo confirmar: configurar series o el perfil tributario no habilita la emisión de comprobantes oficiales. Emite tus boletas y facturas en SUNAT Operaciones en Línea.";

@Injectable({ providedIn: "root" })
export class FiscalIssuanceService {
  private readonly http = inject(HttpClient);
  private readonly endpoint = `${environment.apiUrl}/billing/issuance-status`;
  private readonly current = signal<FiscalIssuanceState>("UNKNOWN");

  readonly state = this.current.asReadonly();
  /** Only an explicit SIMULATION offers integrated issuance. Unknown, unreadable or DISABLED never do (fail closed). */
  readonly integratedIssuanceAvailable = computed(() => this.current() === "SIMULATION");

  /** Never errors: anything but a well-formed answer leaves the capability unknown, which is treated as unavailable. */
  load(): Observable<FiscalIssuanceState> {
    return this.http.get<unknown>(this.endpoint).pipe(
      timeout(4000),
      map((body): FiscalIssuanceState => {
        const mode = body !== null && typeof body === "object" ? (body as Record<string, unknown>)["mode"] : null;
        return mode === "SIMULATION" || mode === "DISABLED" ? mode : "UNKNOWN";
      }),
      catchError(() => of<FiscalIssuanceState>("UNKNOWN")),
      tap(state => this.current.set(state)),
    );
  }

  private pending: Subscription | null = null;

  /**
   * Fire and forget: reads the capability without ever blocking navigation or rendering. Until the answer arrives (or when it
   * never does) the capability stays unknown, which every screen treats as unavailable. A read already in flight is reused.
   */
  refresh(): void {
    if (this.pending && !this.pending.closed) return;
    this.pending = this.load().subscribe();
  }

  /** Back to unknown, e.g. when the session that read the capability ends. */
  reset(): void { this.current.set("UNKNOWN"); }
}

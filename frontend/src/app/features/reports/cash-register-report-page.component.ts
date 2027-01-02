import { CommonModule } from "@angular/common";
import { HttpContext, HttpErrorResponse } from "@angular/common/http";
import { ChangeDetectorRef, inject, Component, DoCheck, effect, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { Subscription, take } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import {
  BOUND_AUTH_CREDENTIALS,
  BoundAuthSessionError,
  createBoundAuthContext,
} from "../../core/auth/bound-auth-context";
import { toHttpErrorMessage } from "./data/http-error-message";
import { CashRegisterReportResponse } from "./data/reports.models";
import { ReportsService } from "./data/reports.service";
import { SESSION_MARKER_KEY } from '../../core/auth/session-marker';

@Component({
    selector: "app-cash-register-report-page",
    imports: [CommonModule, ReactiveFormsModule],
    template: `
    <section class="ui-card ui-module-page cash-report-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Reporteria comercial</p>
          <h1 class="ui-page-title">Reporte de caja</h1>
          <p class="ui-page-description">
            Consulta apertura, cierre y diferencia operativa por sesion de caja.
          </p>
        </div>
      </header>

      @if (permissionMessage) {
        <p class="ui-alert ui-alert--error" role="alert">
          {{ permissionMessage }}
        </p>
      }
      @if (errorMessage) {
        <p class="ui-alert ui-alert--error" role="alert">
          {{ errorMessage }}
        </p>
      }

      <section class="ui-module-section">
        <header class="ui-module-section__head">
          <h2 class="ui-module-section__title">Consulta por sesion</h2>
        </header>

        <form
          class="ui-filter-grid cash-filters"
          [formGroup]="filtersForm"
          (ngSubmit)="loadById()"
        >
          <label class="ui-field">
            <span>CashRegisterId</span>
            <input
              type="number"
              min="1"
              step="1"
              formControlName="cashRegisterId"
              [attr.readonly]="!canView ? '' : null"
            />
          </label>

          <div class="ui-filter-actions cash-filter-actions">
            <button
              type="submit"
              class="ui-button ui-button--primary"
              [disabled]="loading || !canView"
            >
              Consultar
            </button>
          </div>
        </form>
      </section>

      @if (statusMessage) {
        <p role="status">{{ statusMessage }}</p>
      }
      @if (report) {
        <p class="ui-kpi-label">Resultado de caja #{{ queriedId }}</p>
      }
      @if (report && report.status === 'OPEN') {
        <p class="ui-alert ui-alert--info" role="note">
          Caja abierta: los importes son informativos. El efectivo esperado, el contado y la diferencia se determinan al cerrar la caja.
        </p>
      }
      @if (report) {
        <section class="ui-kpi-grid">
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Apertura</p>
            <p class="ui-kpi-value">
              {{ numberOf(report.openingAmount) | number: "1.2-2" }}
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Esperado</p>
            <p class="ui-kpi-value">
              {{ report.status === 'OPEN' ? 'Pendiente al cierre' : (numberOf(report.expectedCashAmount) | number: "1.2-2") }}
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Contado</p>
            <p class="ui-kpi-value">
              {{ report.status === 'OPEN' ? 'Pendiente al cierre' : (numberOf(report.countedAmount) | number: "1.2-2") }}
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Diferencia</p>
            <p
              class="ui-kpi-value"
              [ngClass]="report.status === 'OPEN' ? '' : differenceClass(report.differenceAmount)"
            >
              {{ report.status === 'OPEN' ? 'Pendiente al cierre' : (numberOf(report.differenceAmount) | number: "1.2-2") }}
            </p>
            <p class="ui-kpi-note">Contado - Esperado</p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Total ventas</p>
            <p class="ui-kpi-value">
              {{ numberOf(report.totalSales) | number: "1.2-2" }}
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Estado</p>
            <p class="status-chip-wrap">
              <span class="ui-chip" [ngClass]="statusChipClass(report.status)">
                {{ report.status }}
              </span>
            </p>
          </article>
        </section>
      }

      @if (report) {
        <section class="ui-module-section">
          <header class="ui-module-section__head">
            <h2 class="ui-module-section__title">Pagos recibidos por método de pago</h2>
            <p class="ui-kpi-note">
              Son importes recibidos del cliente: el efectivo incluye el vuelto entregado. El efectivo neto de la caja es
              apertura + efectivo recibido − vuelto, y se calcula al cerrarla.
            </p>
          </header>

          <div class="ui-table-wrapper">
            <table class="ui-table cash-table">
              <thead>
                <tr>
                  <th>Método</th>
                  <th>Importe recibido</th>
                </tr>
              </thead>
              <tbody>
                @for (row of report.salesByPaymentMethod; track row) {
                  <tr>
                    <td>{{ row.paymentMethod }}</td>
                    <td>{{ numberOf(row.amount) | number: "1.2-2" }}</td>
                  </tr>
                }
                @if (report.salesByPaymentMethod.length === 0) {
                  <tr>
                    <td colspan="2" class="ui-table__empty">
                      <div class="ui-empty-state">
                        Sin ventas registradas para esta caja.
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }
    </section>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .cash-filters {
        grid-template-columns: minmax(260px, 420px) auto;
      }

      .cash-filter-actions {
        align-self: end;
      }

      .cash-table {
        min-width: 460px;
      }

      .status-chip-wrap {
        margin: 0;
      }

      .value-positive {
        color: var(--color-success);
      }

      .value-negative {
        color: var(--color-danger);
      }

      .value-neutral {
        color: var(--color-text-primary);
      }

      @media (max-width: 760px) {
        .cash-filters {
          grid-template-columns: 1fr;
        }
      }
    `,
    ]
})
export class CashRegisterReportPageComponent implements OnInit, OnDestroy, DoCheck {
  readonly filtersForm = this.formBuilder.group({
    cashRegisterId: [""],
  });

  canView = false;
  loading = false;
  report: CashRegisterReportResponse | null = null;

  permissionMessage = "";
  errorMessage = "";
  statusMessage = "";
  queriedId: number | null = null;

  private context: HttpContext | null = null;
  private readonly scope = new Subscription();
  private pending: Subscription | null = null;

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly reportsService: ReportsService,
  ) {
    effect(() => { this.checkReportPermissions(); });
  }

  ngOnInit(): void {
    let context: HttpContext;
    try {
      context = createBoundAuthContext(this.authService.getSessionId());
    } catch {
      this.retire("No se pudo validar la sesión. Vuelve a abrir el reporte.");
      return;
    }
    this.context = context;
    this.scope.add(this.authService.credentialChanges$.subscribe(() => this.checkSession()));
    this.statusMessage = "Validando permisos…";
    this.scope.add(this.filtersForm.controls.cashRegisterId.valueChanges.subscribe(() => {
      if (!this.ownsView() || !this.canView) return;
      const hadQuery = this.queriedId !== null;
      this.clearQuery();
      this.statusMessage = hadQuery ? "Consulta descartada. Pulsa Consultar con el nuevo ID." : "";
      this.changeDetector.markForCheck();
    }));
    this.scope.add(this.authService.me(context).pipe(take(1)).subscribe({
      next: user => {
        if (!this.ownsView()) return;
        if (!user || !this.hasReportRole(user.roles)) {
          this.retire("No tienes permisos para ver este reporte.");
          return;
        }
        this.canView = true;
        this.statusMessage = "Introduce un ID y pulsa Consultar.";
        this.changeDetector.markForCheck();
      },
      error: () => {
        if (this.ownsView()) this.retire("No se pudo validar permisos del usuario.");
      },
    }));
  }

  ngDoCheck(): void { this.ownsView(); }

  @HostListener("window:storage", ["$event"])
  @HostListener("window:focus")
  checkSession(event?: StorageEvent): void {
    if (!this.ownsView()) return;
    if (event?.storageArea === localStorage
      && (event.key === null || event.key === SESSION_MARKER_KEY)) {
      this.retire("La sesión cambió. Vuelve a abrir el reporte.");
    }
  }

  ngOnDestroy(): void { this.retire(""); }

  private ownsView(): boolean {
    const context = this.context;
    if (!context) return false;
    try {
      if (this.authService.getSessionId() === context.get(BOUND_AUTH_CREDENTIALS)?.sessionId) {
        return this.checkReportPermissions();
      }
    } catch {
      // The current session cannot be proven.
    }
    this.retire("La sesión cambió o no se pudo verificar. Vuelve a abrir el reporte.");
    return false;
  }

  private hasReportRole(roles: readonly string[]): boolean {
    return !roles.includes("CAJERO") && (roles.includes("ADMIN") || roles.includes("SUPERVISOR"));
  }

  private checkReportPermissions(): boolean {
    const profile = this.authService.verifiedProfile();
    if (this.canView && profile && !this.hasReportRole(profile.roles)) {
      this.retire("No tienes permisos para ver este reporte.");
      return false;
    }
    return true;
  }

  private retire(message: string): void {
    this.context = null;
    this.scope.unsubscribe();
    this.canView = false;
    this.clearQuery();
    this.statusMessage = "";
    this.permissionMessage = message;
    this.filtersForm.reset({ cashRegisterId: "" }, { emitEvent: false });
    this.changeDetector.markForCheck();
  }

  private clearQuery(): void {
    const active = this.pending;
    this.pending = null;
    active?.unsubscribe();
    this.loading = false;
    this.queriedId = null;
    this.report = null;
    this.errorMessage = "";
  }

  loadById(): void {
    const context = this.context;
    if (!context || !this.ownsView() || !this.canView || this.loading) return;
    this.clearQuery();
    this.statusMessage = "";
    const id = Number(this.filtersForm.controls.cashRegisterId.value);
    if (!Number.isSafeInteger(id) || id <= 0) {
      this.errorMessage = "Ingresa un ID de caja válido.";
      return;
    }

    const active = new Subscription();
    this.pending = active;
    this.queriedId = id;
    this.loading = true;
    this.statusMessage = "Consultando caja #" + id + "…";
    this.changeDetector.markForCheck();
    const ownsRead = () => this.ownsView() && this.pending === active && this.queriedId === id;
    active.add(this.reportsService.cashRegister(id, context).pipe(take(1)).subscribe({
      next: response => {
        if (!ownsRead()) return;
        this.loading = false;
        this.pending = null;
        this.statusMessage = "";
        if (!response || !Array.isArray(response.salesByPaymentMethod)) {
          this.errorMessage = "La respuesta del reporte no es válida.";
          this.changeDetector.markForCheck();
          return;
        }
        this.report = {
          ...response,
          openingAmount: this.numberOf(response.openingAmount),
          countedAmount: this.numberOf(response.countedAmount),
          expectedCashAmount: this.numberOf(response.expectedCashAmount),
          differenceAmount: this.numberOf(response.differenceAmount),
          totalSales: this.numberOf(response.totalSales),
          salesByPaymentMethod: response.salesByPaymentMethod.map(row => ({
            ...row,
            amount: this.numberOf(row.amount),
          })),
        };
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        if (!ownsRead()) return;
        if (error instanceof BoundAuthSessionError
          || (error instanceof HttpErrorResponse && [401, 403].includes(error.status))) {
          this.retire("La sesión o el permiso ya no están vigentes. Vuelve a abrir el reporte.");
          return;
        }
        this.loading = false;
        this.pending = null;
        this.statusMessage = "";
        this.errorMessage = error instanceof HttpErrorResponse && error.status === 404
          ? "No se encontró un reporte para la caja #" + id + "."
          : toHttpErrorMessage(error, "No se pudo cargar el reporte de caja.");
        this.changeDetector.markForCheck();
      },
    }));
  }

  numberOf(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  differenceClass(value: unknown): string {
    const amount = this.numberOf(value);
    if (amount > 0) {
      return "value-positive";
    }
    if (amount < 0) {
      return "value-negative";
    }
    return "value-neutral";
  }

  statusChipClass(status: string): string {
    return status === "CLOSED" ? "ui-chip--success" : "ui-chip--warning";
  }
}

import { Subscription } from "rxjs";
import { createBoundAuthContext } from "../../core/auth/bound-auth-context";
import { formatCommercialDay, isCommercialDate } from "../../shared/utils/commercial-date";
import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, inject, Component, DoCheck, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";

import { AuthService } from "../../core/auth/auth.service";
import { toHttpErrorMessage } from "./data/http-error-message";
import {
  PaymentMethodAmountResponse,
  SalesByDayResponse,
  SalesReportResponse,
} from "./data/reports.models";
import { ReportsService } from "./data/reports.service";

@Component({
    selector: "app-sales-report-page",
    imports: [CommonModule, ReactiveFormsModule],
    template: `
    <section class="ui-card ui-module-page sales-report-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Reporteria comercial</p>
          <h1 class="ui-page-title">Reporte de ventas</h1>
          <p class="ui-page-description">
            Analiza monto vendido, volumen de tickets y comportamiento diario. Calendario America/Lima; sin fechas se consultan los últimos 30 días.
          </p>
        </div>
      </header>

      @if (permissionMessage) {
        <p class="ui-alert ui-alert--error">
          {{ permissionMessage }}
        </p>
      }
      @if (errorMessage) {
        <p class="ui-alert ui-alert--error">
          {{ errorMessage }}
        </p>
      }

      <section class="ui-module-section">
        <header class="ui-module-section__head">
          <h2 class="ui-module-section__title">Filtros</h2>
        </header>

        <form
          class="ui-filter-grid sales-filters"
          [formGroup]="filtersForm"
          (ngSubmit)="applyFilters()"
        >
          <label class="ui-field">
            <span>Desde</span>
            <input type="date" formControlName="from" />
          </label>

          <label class="ui-field">
            <span>Hasta</span>
            <input type="date" formControlName="to" />
          </label>

          <div class="ui-filter-actions sales-filter-actions">
            <button
              type="submit"
              class="ui-button ui-button--primary"
              [disabled]="loading || !canView"
            >
              Filtrar
            </button>
            <button
              type="button"
              class="ui-button ui-button--secondary"
              (click)="clearFilters()"
              [disabled]="loading || !canView"
            >
              Limpiar
            </button>
          </div>
        </form>
      </section>

      @if (report) {
        <section class="ui-kpi-grid">
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Total vendido</p>
            <p class="ui-kpi-value">
              {{ numberOf(report.totalSalesAmount) | number: "1.2-2" }}
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Cantidad de ventas</p>
            <p class="ui-kpi-value">{{ report.totalSalesCount }}</p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Ticket promedio</p>
            <p class="ui-kpi-value">
              {{ numberOf(report.averageTicket) | number: "1.2-2" }}
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Ventas anuladas</p>
            <p class="ui-kpi-value">{{ report.voidedSalesCount }}</p>
          </article>
        </section>
      }

      @if (report) {
        <section class="ui-module-section">
          <header class="ui-module-section__head">
            <h2 class="ui-module-section__title">Ventas por metodo de pago</h2>
          </header>

          <div class="ui-table-wrapper">
            <table class="ui-table sales-table">
              <thead>
                <tr>
                  <th>Metodo</th>
                  <th>Monto</th>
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
                        Sin datos en el rango seleccionado.
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      @if (report) {
        <section class="ui-module-section">
          <header class="ui-module-section__head">
            <h2 class="ui-module-section__title">Ventas por dia</h2>
          </header>

          <div class="ui-table-wrapper">
            <table class="ui-table sales-table">
              <thead>
                <tr>
                  <th>Dia</th>
                  <th>Cantidad</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                @for (row of report.salesByDay; track row) {
                  <tr>
                    <td>{{ formatDay(row.day) }}</td>
                    <td>{{ row.salesCount }}</td>
                    <td>{{ numberOf(row.totalAmount) | number: "1.2-2" }}</td>
                  </tr>
                }
                @if (report.salesByDay.length === 0) {
                  <tr>
                    <td colspan="3" class="ui-table__empty">
                      <div class="ui-empty-state">
                        Sin datos en el rango seleccionado.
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
      .sales-filters {
        grid-template-columns: 1fr 1fr auto;
      }

      .sales-filter-actions {
        align-self: end;
      }

      .sales-table {
        min-width: 560px;
      }

      @media (max-width: 760px) {
        .sales-filters {
          grid-template-columns: 1fr;
        }
      }
    `,
    ]
})
export class SalesReportPageComponent implements OnInit, OnDestroy, DoCheck {
  readonly filtersForm = this.formBuilder.group({
    from: [""],
    to: [""],
  });

  canView = false;
  readonly formatDay = formatCommercialDay;
  private credential: string | null = null;
  private generation = 0;
  private destroyed = false;
  private request = new Subscription();
  private profile = new Subscription();
  private current(generation = this.generation): boolean {
    return !this.destroyed && generation === this.generation && !!this.credential && this.credential === this.authService.getSessionId();
  }
  ngDoCheck(): void { this.checkSession(); }
  @HostListener("window:storage")
  @HostListener("window:focus")
  checkSession(): void {
    if (!this.credential || this.credential === this.authService.getSessionId()) return;
    this.credential = null;
    this.generation++; this.request.unsubscribe(); this.profile.unsubscribe(); this.report = null; this.canView = false; this.loading = false;
    this.permissionMessage = "La sesión cambió. Vuelve a abrir el reporte.";
    this.changeDetector.markForCheck();
  }
  ngOnDestroy(): void { this.destroyed = true; this.generation++; this.request.unsubscribe(); this.profile.unsubscribe(); }
  loading = false;
  report: SalesReportResponse | null = null;

  permissionMessage = "";
  errorMessage = "";

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly reportsService: ReportsService,
  ) {}

  ngOnInit(): void {
    this.credential = this.authService.getSessionId();
    if (!this.credential) { this.permissionMessage = "Inicia sesión para consultar el reporte."; return; }
    this.profile.add(this.authService.credentialChanges$.subscribe(() => this.checkSession()));
    this.profile.add(this.authService.me(createBoundAuthContext(this.credential)).subscribe({
      next: (user) => {
        if (!this.current()) return;
        this.canView = user.roles.some((role) =>
          ["ADMIN", "SUPERVISOR"].includes(role),
        );

        if (!this.canView) {
          this.permissionMessage = "No tienes permisos para ver este reporte.";
          this.changeDetector.markForCheck();
          return;
        }

        this.loadReport();
      },
      error: () => {
        if (!this.current()) return;
        this.permissionMessage = "No se pudo validar permisos del usuario.";
        this.changeDetector.markForCheck();
      },
    }));
  }

  applyFilters(): void {
    this.loadReport();
  }

  clearFilters(): void {
    this.filtersForm.reset({ from: "", to: "" });
    this.loadReport();
  }

  numberOf(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private loadReport(): void {
    if (!this.canView || !this.current()) return;

    const raw = this.filtersForm.getRawValue();
    this.request.unsubscribe(); const generation = ++this.generation; this.report = null; this.loading = false;
    if ([raw.from, raw.to].some(date => !!date && !isCommercialDate(date))) { this.errorMessage = "Ingresa fechas válidas YYYY-MM-DD."; return; }
    if (raw.from && raw.to && raw.from > raw.to) { this.errorMessage = "La fecha Desde no puede ser mayor que Hasta."; return; }

    this.loading = true;
    this.errorMessage = "";

    this.request = this.reportsService
      .sales({
        from: this.normalizeOptional(raw.from),
        to: this.normalizeOptional(raw.to),
      }, createBoundAuthContext(this.credential))
      .subscribe({
        next: (response) => {
          if (!this.current(generation)) return;
          this.loading = false;
          this.report = this.normalizeReport(response);
          this.changeDetector.markForCheck();
        },
        error: (error: unknown) => {
          if (!this.current(generation)) return;
          this.loading = false;
          this.errorMessage = toHttpErrorMessage(
            error,
            "No se pudo cargar el reporte de ventas.",
          );
          this.changeDetector.markForCheck();
        },
      });
  }

  private normalizeReport(report: SalesReportResponse): SalesReportResponse {
    return {
      ...report,
      totalSalesAmount: this.numberOf(report.totalSalesAmount),
      averageTicket: this.numberOf(report.averageTicket),
      salesByPaymentMethod: report.salesByPaymentMethod.map(
        (row: PaymentMethodAmountResponse) => ({
          ...row,
          amount: this.numberOf(row.amount),
        }),
      ),
      salesByDay: report.salesByDay.map((row: SalesByDayResponse) => ({
        ...row,
        totalAmount: this.numberOf(row.totalAmount),
      })),
    };
  }

  private normalizeOptional(value: unknown): string | null {
    const text = String(value ?? "").trim();
    return text ? text : null;
  }
}

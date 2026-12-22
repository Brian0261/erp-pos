import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, inject, Component, DoCheck, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { Subscription } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import { BoundAuthSessionError, createBoundAuthContext } from "../../core/auth/bound-auth-context";
import { toHttpErrorMessage } from "./data/http-error-message";
import { LowStockItemResponse } from "./data/reports.models";
import { ReportsService } from "./data/reports.service";

@Component({
    selector: "app-low-stock-report-page",
    imports: [CommonModule, ReactiveFormsModule],
    template: `
    <section class="ui-card ui-module-page low-stock-report-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Reporteria de inventario</p>
          <h1 class="ui-page-title">Reporte de stock bajo</h1>
          <p class="ui-page-description">
            Identifica productos con cantidad menor o igual al umbral definido.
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
          <h2 class="ui-module-section__title">Filtro de umbral</h2>
        </header>

        <form
          class="ui-filter-grid low-stock-filters"
          [formGroup]="filtersForm"
          (ngSubmit)="applyFilters()"
        >
          <label class="ui-field">
            <span>Threshold</span>
            <input
              type="number"
              min="0"
              step="0.01"
              formControlName="threshold"
            />
          </label>

          <div class="ui-filter-actions low-stock-actions">
            <button
              type="submit"
              class="ui-button ui-button--primary"
              [disabled]="loading || !canView"
            >
              Aplicar
            </button>
          </div>
        </form>
      </section>

      @if (canView) {
        <section class="ui-kpi-grid">
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Registros encontrados</p>
            <p class="ui-kpi-value">{{ items.length }}</p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Umbral aplicado</p>
            <p class="ui-kpi-value">
              {{
                (appliedThreshold | number: "1.2-2") ?? "-"
              }}
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Estado</p>
            <p class="low-stock-state">
              <span class="ui-chip ui-chip--warning">Alerta de reposicion</span>
            </p>
          </article>
        </section>
      }

      <section class="ui-module-section">
        <header class="ui-module-section__head">
          <h2 class="ui-module-section__title">
            Detalle por producto y almacen
          </h2>
        </header>

        <div class="ui-table-wrapper">
          <table class="ui-table low-stock-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th>SKU</th>
                <th>Barcode</th>
                <th>Almacen</th>
                <th>Stock actual</th>
                <th>Threshold</th>
              </tr>
            </thead>
            <tbody>
              @for (row of items; track row.productId + ':' + row.warehouseId) {
                <tr>
                  <td>{{ row.productName }}</td>
                  <td>{{ row.sku }}</td>
                  <td>{{ row.barcode || "-" }}</td>
                  <td>{{ row.warehouseName }} (#{{ row.warehouseId }})</td>
                  <td>
                    <span
                      class="ui-chip"
                      [ngClass]="stockChipClass(row.currentStock)"
                    >
                      {{ numberOf(row.currentStock) | number: "1.2-2" }}
                    </span>
                  </td>
                  <td>{{ numberOf(row.threshold) | number: "1.2-2" }}</td>
                </tr>
              }
              @if (!loading && items.length === 0) {
                <tr>
                  <td colspan="6" class="ui-table__empty">
                    <div class="ui-empty-state">
                      No hay registros para el threshold seleccionado.
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    </section>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .low-stock-filters {
        grid-template-columns: minmax(220px, 340px) auto;
      }

      .low-stock-actions {
        align-self: end;
      }

      .low-stock-state {
        margin: 0;
      }

      .low-stock-table {
        min-width: 860px;
      }

      @media (max-width: 760px) {
        .low-stock-filters {
          grid-template-columns: 1fr;
        }
      }
    `,
    ]
})
export class LowStockReportPageComponent implements OnInit, DoCheck, OnDestroy {
  private credential: string | null = null;
  private readonly reads = new Subscription();

  readonly filtersForm = this.formBuilder.group({
    threshold: ["5"],
  });

  canView = false;
  loading = false;
  appliedThreshold: number | null = null;
  items: LowStockItemResponse[] = [];

  permissionMessage = "";
  errorMessage = "";

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly reportsService: ReportsService,
  ) {}

  ngOnInit(): void {
    if (this.reads.closed) return;

    const credential = this.readCredential();
    let context;
    try {
      context = createBoundAuthContext(credential);
    } catch {
      this.invalidateSession();
      return;
    }
    this.credential = credential;
    this.reads.add(this.authService.credentialChanges$.subscribe(() => this.ownsSession()));

    this.reads.add(this.authService.me(context).subscribe({
      next: (user) => {
        if (!this.ownsSession()) return;

        this.canView = user.roles.some((role) =>
          ["ADMIN", "SUPERVISOR", "ALMACENERO"].includes(role),
        );

        if (!this.canView) {
          this.permissionMessage = "No tienes permisos para ver este reporte.";
          this.changeDetector.markForCheck();
          return;
        }

        this.loadReport();
      },
      error: (error: unknown) => this.handleReadError(error, () => {
        this.permissionMessage = "No se pudo validar permisos del usuario.";
      }),
    }));
  }

  ngDoCheck(): void {
    this.ownsSession();
  }

  @HostListener("window:storage")
  @HostListener("window:focus")
  checkSession(): void {
    this.ownsSession();
  }

  ngOnDestroy(): void {
    this.credential = null;
    this.reads.unsubscribe();
  }

  private readCredential(): string | null {
    try {
      return this.authService.getSessionId();
    } catch {
      return null;
    }
  }

  private ownsSession(): boolean {
    if (!this.credential) return false;
    if (this.readCredential() === this.credential) return true;
    this.invalidateSession();
    return false;
  }

  private invalidateSession(): void {
    this.credential = null;
    this.reads.unsubscribe();
    this.canView = false;
    this.loading = false;
    this.items = [];
    this.appliedThreshold = null;
    this.errorMessage = "";
    this.permissionMessage = "La sesión cambió o no pudo verificarse. Vuelve a abrir esta vista.";
    this.changeDetector.markForCheck();
  }

  private handleReadError(error: unknown, handleCurrentError: () => void): void {
    if (!this.ownsSession()) return;
    if (error instanceof BoundAuthSessionError) {
      this.invalidateSession();
      return;
    }
    handleCurrentError();
    this.changeDetector.markForCheck();
  }

  applyFilters(): void {
    this.loadReport();
  }

  numberOf(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  stockChipClass(stock: unknown): string {
    const value = this.numberOf(stock);
    if (value <= 0) {
      return "ui-chip--danger";
    }
    if (value < 3) {
      return "ui-chip--warning";
    }
    return "ui-chip--info";
  }

  private loadReport(): void {
    if (!this.ownsSession() || !this.canView || this.loading) return;

    const threshold = this.numberOf(this.filtersForm.controls.threshold.value);
    if (threshold < 0) {
      this.errorMessage = "El threshold debe ser mayor o igual a 0.";
      return;
    }

    this.appliedThreshold ??= threshold;
    this.loading = true;
    this.errorMessage = "";
    this.changeDetector.markForCheck();

    const context = createBoundAuthContext(this.credential);
    this.reads.add(this.reportsService.lowStock(threshold, context).subscribe({
      next: (rows) => {
        if (!this.ownsSession()) return;
        this.loading = false;
        this.appliedThreshold = threshold;
        this.items = rows.map((row) => ({
          ...row,
          currentStock: this.numberOf(row.currentStock),
          threshold: this.numberOf(row.threshold),
        }));
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => this.handleReadError(error, () => {
        this.loading = false;
        this.errorMessage = toHttpErrorMessage(
          error,
          "No se pudo cargar el reporte de stock bajo.",
        );
      }),
    }));
  }
}

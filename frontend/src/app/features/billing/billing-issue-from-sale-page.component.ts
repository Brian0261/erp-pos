import { injectSessionIntent } from "../../core/auth/session-intent";
import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnInit, inject, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { forkJoin } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import { SaleResponse } from "../sales/data/sales.models";
import { SalesService } from "../sales/data/sales.service";
import {
  BillingSeriesResponse,
  BillingEnvironment,
  CreateElectronicDocumentFromSaleRequest,
  ELECTRONIC_DOCUMENT_TYPES,
  ElectronicDocumentType,
} from "./data/billing.models";
import { BillingSeriesService } from "./data/billing-series.service";
import { ElectronicDocumentService } from "./data/electronic-document.service";
import { toHttpErrorMessage } from "./data/http-error-message";
import { FISCAL_ISSUANCE_DISABLED_NOTICE, FiscalIssuanceService } from "./data/fiscal-issuance.service";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";

@Component({
    selector: "app-billing-issue-from-sale-page",
    imports: [CommonModule, ReactiveFormsModule, RouterLink],
    template: `
    @if (sale) {
      <section class="ui-card billing-issue-page">
        <header class="ui-page-head">
          <div>
            <h1 class="ui-page-title">Emitir comprobante pendiente</h1>
            <p class="ui-page-description">
              Emite el comprobante de una venta ya registrada.
            </p>
            <p class="ui-page-description">
              Revisa la venta, selecciona la serie y completa los datos del cliente si corresponde.
            </p>
            <p class="ui-page-description ui-page-description--meta">
              Venta: {{ sale.saleNumber }} · ID interno: {{ sale.id }}
            </p>
          </div>
          <a
            class="ui-button ui-button--secondary"
            [routerLink]="['/ventas', sale.id]"
          >
            Ver venta
          </a>
        </header>

        @if (!fiscalIssuanceAvailable) {
          <p class="ui-alert ui-alert--warning" role="note">
            {{ fiscalDisabledNotice }}
          </p>
        }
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
        @if (successMessage) {
          <p class="ui-alert ui-alert--success">
            {{ successMessage }}
          </p>
        }
        @if (hasExistingDocument) {
          <div class="form-actions">
            <p class="ui-alert ui-alert--error">
              Esta venta ya tiene comprobante asociado.
            </p>
            @if (existingDocumentId) {
              <a
                class="ui-button ui-button--secondary"
                [routerLink]="['/facturacion/comprobantes', existingDocumentId]"
              >
                Ver comprobante
              </a>
            }
            <a class="ui-button ui-button--secondary" [routerLink]="['/facturacion/comprobantes']">
              Volver a Comprobantes
            </a>
            <a class="ui-button ui-button--secondary" [routerLink]="['/ventas', sale.id]">
              Volver a Venta
            </a>
          </div>
        }

        <section class="steps-strip">
          <span class="ui-badge step-badge">Paso 1: Venta</span>
          <span class="ui-badge step-badge">Paso 2: Tipo y serie</span>
          <span class="ui-badge step-badge">Paso 3: Cliente</span>
          <span class="ui-badge step-badge">Paso 4: Confirmacion</span>
        </section>

        <section class="summary-grid">
          <article class="summary-card">
            <h2>Venta</h2>
            <div class="kv-row"><span class="label">Estado</span><strong>{{ saleStatusLabel(sale.status) }}</strong></div>
            <div class="kv-row"><span class="label">Total</span><strong>{{ formatCurrency(sale.totalAmount) }}</strong></div>
            <div class="kv-row"><span class="label">Fecha</span><strong>{{ formatDate(sale.soldAt) }}</strong></div>
          </article>

          <article class="summary-card">
            <h2>Referencia de venta</h2>
            <div class="kv-row"><span class="label">Referencia</span><strong>{{ sale.saleNumber }}</strong></div>
            <div class="kv-row"><span class="label">ID interno</span><strong>{{ sale.id }}</strong></div>
            <div class="kv-row"><span class="label">Registrado por</span><strong>{{ sale.createdBy || "-" }}</strong></div>
          </article>

          <article class="summary-card">
            <h2>Operación</h2>
            <div class="kv-row"><span class="label">Caja</span><strong>Sesión {{ sale.cashRegisterSessionId }}</strong></div>
            <div class="kv-row"><span class="label">Almacén</span><strong>Almacén {{ sale.warehouseId }}</strong></div>
            <div class="kv-row"><span class="label">Usuario</span><strong>{{ sale.createdBy }}</strong></div>
          </article>

          <article class="summary-card">
            <h2>Comprobante a emitir</h2>
            <div class="kv-row"><span class="label">Tipo</span><strong>{{ typeLabel(form.controls.documentType.value || "RECEIPT") }}</strong></div>
            <div class="kv-row"><span class="label">Serie</span><strong>{{ selectedSeriesLabel() }}</strong></div>
            <div class="kv-row"><span class="label">Total de referencia</span><strong>{{ formatCurrency(sale.totalAmount) }}</strong></div>
          </article>
        </section>

        @if (!hasExistingDocument) {
          <form
            [formGroup]="form"
            class="form-layout"
            (ngSubmit)="submit()"
          >
            <section class="form-section">
              <header class="section-head">
                <h2>Paso 2: Tipo y serie</h2>
              </header>

              <div class="form-grid form-grid--two">
                <label class="field">
                  <span>Tipo comprobante *</span>
                  <select formControlName="documentType" (change)="onTypeChanged()">
                    @for (type of documentTypes; track type) {
                      <option [value]="type">
                        {{ typeLabel(type) }}
                      </option>
                    }
                  </select>
                  <small class="field-help" aria-hidden="true">&nbsp;</small>
                </label>

                <label class="field">
                  <span>Serie *</span>
                  <select formControlName="billingSeriesId">
                    <option [ngValue]="null">Selecciona serie</option>
                    @for (series of filteredSeries; track series.id) {
                      <option
                        [ngValue]="series.id"
                      >
                        {{ series.series }} - {{ environmentLabel(series.environment) }}
                      </option>
                    }
                  </select>
                  <small
                    class="field-help"
                    [ngClass]="{ 'field-help--error': isInvalid('billingSeriesId') }"
                  >
                    {{ isInvalid("billingSeriesId") ? "Debes seleccionar una serie." : " " }}
                  </small>
                </label>
              </div>
            </section>

            <section class="form-section">
              <header class="section-head">
                <h2>Paso 3: Datos del cliente</h2>
              </header>

              <div class="form-grid form-grid--two">
                <label class="field">
                  <span>Nombre cliente</span>
                  <input
                    type="text"
                    maxlength="180"
                    formControlName="customerName"
                  />
                  @if (invoiceCustomerInvalid()) {
                    <small class="field-error">
                      Para FACTURA, customerName y customerDocument son obligatorios.
                    </small>
                  }
                </label>

                <label class="field">
                  <span>Documento cliente</span>
                  <input
                    type="text"
                    maxlength="40"
                    formControlName="customerDocument"
                  />
                  @if (invoiceCustomerInvalid()) {
                    <small class="field-error">
                      Para FACTURA, customerName y customerDocument son obligatorios.
                    </small>
                  }
                </label>
              </div>

              @if (form.controls.documentType.value === 'RECEIPT') {
                <p class="ui-alert ui-alert--info">
                  Puedes emitir como consumidor final. Si necesitas identificar al cliente, completa nombre y documento.
                </p>
              }
              @if (form.controls.documentType.value === 'INVOICE') {
                <p class="ui-alert ui-alert--warning">
                  Para factura, completa razon social/RUC o los datos requeridos segun el formulario actual.
                </p>
              }
            </section>

            <div class="form-actions">
              <button
                type="submit"
                class="ui-button ui-button--primary"
                [disabled]="submitting || !canIssue || !fiscalIssuanceAvailable"
              >
                {{ submitting ? "Emitiendo..." : "Emitir comprobante" }}
              </button>
            </div>
          </form>
        }

        <section class="data-section">
          <header class="section-head">
            <h2>Items de venta</h2>
          </header>

          <div class="ui-table-wrapper">
            <table class="ui-table issue-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Cant.</th>
                  <th>P. unitario</th>
                  <th>Descuento</th>
                  <th>Importe</th>
                </tr>
              </thead>
              <tbody>
                @for (item of sale.items; track item.id) {
                  <tr>
                    <td>
                      <div class="item-primary">{{ productPrimaryLabel(item.productName) }}</div>
                      <div class="item-secondary">SKU: {{ item.sku || "Sin SKU" }}</div>
                      @if (item.barcode) {
                        <div class="item-secondary">Codigo: {{ item.barcode }}</div>
                      }
                    </td>
                    <td>{{ item.quantity | number: "1.0-3" }}</td>
                    <td>{{ formatCurrency(item.unitPrice) }}</td>
                    <td>{{ formatCurrency(item.discountAmount) }}</td>
                    <td>{{ formatCurrency(item.lineTotal) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      </section>
    } @else if (errorMessage) {
      <p class="ui-alert ui-alert--error" role="alert">{{ errorMessage }}</p>
    }
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .billing-issue-page {
        padding: var(--space-5);
        display: grid;
        gap: var(--space-4);
      }

      h2 {
        margin: 0;
        font-size: 1.05rem;
      }

      .steps-strip {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
      }

      .step-badge {
        background: #e0e7ff;
        color: #3730a3;
        font-weight: 700;
      }

      .summary-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(240px, 1fr));
        gap: var(--space-3);
      }

      .summary-card {
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-surface);
        padding: var(--space-3);
        display: grid;
        gap: var(--space-2);
      }

      .kv-row {
        display: grid;
        grid-template-columns: minmax(108px, 0.42fr) minmax(0, 1fr);
        gap: var(--space-2);
        align-items: center;
      }

      .ui-page-description--meta {
        font-weight: 700;
      }

      .summary-card .label {
        font-size: var(--font-size-xs);
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: var(--color-text-secondary);
        font-weight: 700;
      }

      .form-layout {
        display: grid;
        gap: var(--space-4);
      }

      .form-section,
      .data-section {
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-surface);
        padding: var(--space-3);
        display: grid;
        gap: var(--space-3);
      }

      .section-head {
        border-bottom: 1px solid var(--color-border-default);
        padding-bottom: var(--space-2);
      }

      .form-grid {
        display: grid;
        gap: var(--space-3);
      }

      .form-grid--two {
        grid-template-columns: repeat(2, minmax(220px, 1fr));
      }

      .field {
        display: grid;
        gap: var(--space-1);
      }

      .field > span {
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
        font-weight: 700;
      }

      input,
      select {
        padding: 0.6rem 0.7rem;
        border: 1px solid var(--color-border-strong);
        border-radius: var(--radius-sm);
        background: var(--color-bg-surface);
      }

      .field-error {
        margin: 0;
        color: var(--color-danger);
        font-size: var(--font-size-xs);
        font-weight: 700;
      }

      .field-help {
        margin: 0;
        min-height: 1.1rem;
        font-size: var(--font-size-xs);
        color: var(--color-text-secondary);
      }

      .field-help--error {
        color: var(--color-danger);
        font-weight: 700;
      }

      .form-actions {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-2);
        flex-wrap: wrap;
      }

      .issue-table {
        min-width: 820px;
      }

      .issue-table td:nth-child(2),
      .issue-table td:nth-child(3),
      .issue-table td:nth-child(4),
      .issue-table td:nth-child(5),
      .issue-table th:nth-child(2),
      .issue-table th:nth-child(3),
      .issue-table th:nth-child(4),
      .issue-table th:nth-child(5) {
        text-align: right;
      }

      .item-primary {
        font-weight: 700;
      }

      .item-secondary {
        color: var(--color-text-secondary);
        font-size: var(--font-size-xs);
      }

      .ui-button[disabled] {
        opacity: 0.55;
        cursor: not-allowed;
      }

      @media (max-width: 900px) {
        .billing-issue-page {
          padding: var(--space-4);
        }

        .summary-grid,
        .form-grid--two {
          grid-template-columns: 1fr;
        }

        .form-actions {
          justify-content: flex-start;
        }
      }
    `,
    ]
})
export class BillingIssueFromSalePageComponent implements OnInit {
  private readonly captureSessionIntent = injectSessionIntent();
  readonly documentTypes = ELECTRONIC_DOCUMENT_TYPES;
  private readonly dateFormatter = new Intl.DateTimeFormat("es-PE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  private readonly currencyFormatter = new Intl.NumberFormat("es-PE", {
    style: "currency",
    currency: "PEN",
  });

  readonly form = this.formBuilder.group({
    documentType: ["RECEIPT" as ElectronicDocumentType, Validators.required],
    billingSeriesId: [null as number | null, Validators.required],
    customerName: ["", Validators.maxLength(180)],
    customerDocument: ["", Validators.maxLength(40)],
  });

  sale: SaleResponse | null = null;
  saleId = 0;
  canIssue = false;
  private readonly fiscalIssuance = inject(FiscalIssuanceService);
  readonly fiscalDisabledNotice = FISCAL_ISSUANCE_DISABLED_NOTICE;
  /** The backend refuses the issuance anyway; the screen does not offer it unless the capability is explicit. */
  get fiscalIssuanceAvailable(): boolean { return this.fiscalIssuance.integratedIssuanceAvailable(); }

  seriesRows: BillingSeriesResponse[] = [];
  filteredSeries: BillingSeriesResponse[] = [];

  submitting = false;
  permissionMessage = "";
  errorMessage = "";
  successMessage = "";
  hasExistingDocument = false;
  existingDocumentId: number | null = null;

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly route: ActivatedRoute,
    private readonly router: Router,
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly salesService: SalesService,
    private readonly billingSeriesService: BillingSeriesService,
    private readonly electronicDocumentService: ElectronicDocumentService,
    private readonly confirmDialogService: ConfirmDialogService,
  ) {}

  ngOnInit(): void {
    const id = Number(this.route.snapshot.paramMap.get("saleId"));
    if (!Number.isFinite(id) || id <= 0) {
      this.errorMessage = "Ingresa una venta valida para continuar.";
      return;
    }

    this.saleId = id;

    this.authService.me().subscribe({
      next: (user) => {
        this.canIssue = user.roles.some((role) =>
          ["ADMIN", "SUPERVISOR", "CAJERO"].includes(role),
        );

        if (!this.canIssue) {
          this.permissionMessage =
            "No tienes permisos para emitir comprobantes.";
          this.form.disable();
          return;
        }

        this.loadData();
        this.changeDetector.markForCheck();
      },
      error: () => {
        this.permissionMessage = "No se pudo validar permisos del usuario.";
        this.changeDetector.markForCheck();
      },
    });
  }

  isInvalid(controlName: string): boolean {
    const control = this.form.get(controlName);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  invoiceCustomerInvalid(): boolean {
    const type = this.form.controls.documentType.value;
    if (type !== "INVOICE") {
      return false;
    }

    const name = this.normalizeOptional(this.form.controls.customerName.value);
    const doc = this.normalizeOptional(
      this.form.controls.customerDocument.value,
    );

    const touched =
      this.form.controls.customerName.dirty ||
      this.form.controls.customerName.touched ||
      this.form.controls.customerDocument.dirty ||
      this.form.controls.customerDocument.touched;

    return touched && (!name || !doc);
  }

  onTypeChanged(): void {
    this.filterSeries();
  }

  typeLabel(type: ElectronicDocumentType): string {
    return type === "INVOICE" ? "Factura" : "Boleta";
  }

  environmentLabel(environment: BillingEnvironment): string {
    switch (environment) {
      case "LOCAL":
        return "Local";
      case "BETA":
        return "Beta";
      case "PROD":
        return "Produccion";
      default:
        return environment;
    }
  }

  saleStatusLabel(status: string | null | undefined): string {
    if (status === "COMPLETED") {
      return "Completada";
    }
    if (status === "VOIDED") {
      return "Anulada";
    }
    return status || "-";
  }

  formatDate(value: string | null | undefined): string {
    if (!value) {
      return "-";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "-";
    }
    return this.dateFormatter.format(date);
  }

  formatCurrency(amount: number | null | undefined): string {
    return this.currencyFormatter.format(amount ?? 0);
  }

  selectedSeriesLabel(): string {
    const selectedId = Number(this.form.controls.billingSeriesId.value);
    if (!Number.isFinite(selectedId) || selectedId <= 0) {
      return "Sin seleccionar";
    }
    const selected = this.filteredSeries.find((row) => row.id === selectedId);
    return selected ? selected.series : "Sin seleccionar";
  }

  async submit(): Promise<void> {
    if (!this.canIssue || !this.sale || !this.fiscalIssuanceAvailable) {
      return;
    }

    this.errorMessage = "";
    this.successMessage = "";

    if (this.sale.status !== "COMPLETED") {
      this.errorMessage = "Solo se pueden emitir comprobantes para ventas completadas.";
      return;
    }

    this.submitting = true;
    this.electronicDocumentService.listBySaleId(this.sale.id).subscribe({
      next: async (rows) => {
        if (rows.length > 0) {
          this.submitting = false;
          this.hasExistingDocument = true;
          this.existingDocumentId = rows[0]?.id ?? null;
          this.errorMessage = "Esta venta ya tiene comprobante asociado.";
          this.changeDetector.markForCheck();
          return;
        }
        this.submitWithValidatedSale();
      },
      error: () => {
        this.submitting = false;
        this.errorMessage =
          "No pudimos validar si la venta ya tiene comprobante. Intentalo nuevamente.";
        this.changeDetector.markForCheck();
      },
    });
  }

  private async submitWithValidatedSale(): Promise<void> {
    if (!this.sale) {
      this.submitting = false;
      this.changeDetector.markForCheck();
      return;
    }

    if (this.form.invalid) {
      this.submitting = false;
      this.form.markAllAsTouched();
      this.changeDetector.markForCheck();
      return;
    }

    const raw = this.form.getRawValue();
    const documentType = raw.documentType as ElectronicDocumentType;
    const customerName = this.normalizeOptional(raw.customerName);
    const customerDocument = this.normalizeOptional(raw.customerDocument);

    if (documentType === "INVOICE" && (!customerName || !customerDocument)) {
      this.submitting = false;
      this.errorMessage = "Para Factura debes completar nombre y documento del cliente.";
      this.changeDetector.markForCheck();
      return;
    }

    const ownsIntent = this.captureSessionIntent();
    const confirmed = await this.confirmDialogService.confirm({
      title: "Emitir comprobante",
      description: this.buildIssueConfirmationMessage(documentType),
      confirmText: "Emitir",
      cancelText: "Volver",
      variant: "info",
    });

    if (!confirmed || !ownsIntent()) {
      this.submitting = false;
      this.changeDetector.markForCheck();
      return;
    }

    const payload: CreateElectronicDocumentFromSaleRequest = {
      documentType,
      billingSeriesId: Number(raw.billingSeriesId),
      customerName,
      customerDocument,
    };

    this.electronicDocumentService
      .createFromSale(this.sale.id, payload)
      .subscribe({
        next: (document) => {
          this.submitting = false;
          this.successMessage = `Comprobante ${document.fullNumber} emitido correctamente.`;
          this.router.navigate(["/facturacion/comprobantes", document.id]);
        },
        error: (error: unknown) => {
          this.submitting = false;
          this.errorMessage = toHttpErrorMessage(
            error,
            "No se pudo emitir comprobante desde venta.",
          );
          this.changeDetector.markForCheck();
        },
      });
  }

  private loadData(): void {
    forkJoin({
      sale: this.salesService.getById(this.saleId),
      seriesRows: this.billingSeriesService.list(),
      documents: this.electronicDocumentService.listBySaleId(this.saleId),
    }).subscribe({
      next: ({ sale, seriesRows, documents }) => {
        this.sale = sale;
        this.hasExistingDocument = documents.length > 0;
        this.existingDocumentId = documents[0]?.id ?? null;
        if (this.hasExistingDocument) {
          this.form.disable();
          this.errorMessage = "Esta venta ya tiene comprobante asociado.";
          this.changeDetector.markForCheck();
          return;
        }
        this.seriesRows = seriesRows.filter((series) => series.active);
        this.filterSeries();
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.errorMessage = toHttpErrorMessage(
          error,
          "No se pudo cargar datos para emitir comprobante.",
        );
        this.changeDetector.markForCheck();
      },
    });
  }

  private filterSeries(): void {
    const selectedType = this.form.controls.documentType.value;
    this.filteredSeries = this.seriesRows.filter(
      (series) => series.documentType === selectedType,
    );

    const currentSeriesId = Number(this.form.controls.billingSeriesId.value);
    if (!this.filteredSeries.some((row) => row.id === currentSeriesId)) {
      this.form.patchValue({ billingSeriesId: null });
    }
  }

  private normalizeOptional(value: unknown): string | null {
    const text = String(value ?? "").trim();
    return text ? text : null;
  }

  private buildIssueConfirmationMessage(documentType: ElectronicDocumentType): string {
    const typeLabel = this.typeLabel(documentType);
    const series = this.selectedSeriesLabel();
    const amount = this.sale ? this.formatCurrency(this.sale.totalAmount) : "-";
    return `Se emitira ${typeLabel} para la venta ${this.sale?.saleNumber} con serie ${series} por ${amount}.`;
  }

  productPrimaryLabel(productName: string | null | undefined): string {
    const normalized = String(productName ?? "").trim();
    if (normalized) {
      return normalized;
    }
    return "Producto sin nombre registrado";
  }
}

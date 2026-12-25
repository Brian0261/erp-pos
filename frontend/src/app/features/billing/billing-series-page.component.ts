import { CommonModule } from "@angular/common";
import { HttpContext, HttpErrorResponse } from "@angular/common/http";
import { ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, inject, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { EMPTY, Subject, finalize, from, lastValueFrom, map, switchMap, take, takeUntil, tap } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import {
  BOUND_AUTH_CREDENTIALS,
  BoundAuthSessionError,
  createBoundAuthContext,
} from "../../core/auth/bound-auth-context";
import { ConfirmDialogOptions, ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import {
  BILLING_ENVIRONMENTS,
  BillingSeriesRequest,
  BillingSeriesResponse,
  ELECTRONIC_DOCUMENT_TYPES,
  ElectronicDocumentType,
} from "./data/billing.models";
import { BillingSeriesService } from "./data/billing-series.service";
import { FISCAL_CONFIGURATION_NOTICE, FiscalIssuanceService } from "./data/fiscal-issuance.service";
import { SeriesRecoveryService } from "./data/series-recovery.service";
import { toHttpErrorMessage } from "./data/http-error-message";
import { SESSION_MARKER_KEY } from '../../core/auth/session-marker';

type SeriesOperation =
  | { kind: "create"; row: null; ifMatch: null; payload: Readonly<BillingSeriesRequest> }
  | { kind: "update" | "activate"; row: Readonly<BillingSeriesResponse>; ifMatch: string; payload: Readonly<BillingSeriesRequest> }
  | { kind: "deactivate"; row: Readonly<BillingSeriesResponse>; ifMatch: string; payload: null };

interface SeriesIntent {
  readonly operation: SeriesOperation;
  readonly draft: string;
  readonly revision: number;
  dispatched: boolean;
  actor: string | null;
  outcomeKnown: boolean;
}

const STALE_SERIES_INTENT =
  "La confirmación ya no es válida. Revisa la información actual y confirma de nuevo.";
const UNCERTAIN_SERIES =
  "No se pudo comprobar el resultado para esta serie. Revisa su estado actual en el listado antes de continuar.";

@Component({
    selector: "app-billing-series-page",
    imports: [CommonModule, ReactiveFormsModule],
    template: `
    <section class="ui-card billing-series-page">
      <header class="ui-page-head">
        <div class="page-copy">
          <h1 class="ui-page-title">Series y numeracion tributaria</h1>
          <p class="ui-page-description page-copy-line">
            Gestiona series por ambiente para boleta y factura con control operativo de numeracion.
          </p>
          <p class="ui-page-description page-copy-line">
            Cada ambiente usa series propias y solo puede existir una serie vigente por tipo de comprobante y ambiente.
          </p>
        </div>
        @if (canManage) {
          <div class="head-actions">
            <span class="ui-badge mode-badge" [class.mode-badge--edit]="!!editingId">
              {{ editingId ? "Modo edicion" : "Formulario cerrado" }}
            </span>
            <button
              type="button"
              class="ui-button ui-button--primary"
              (click)="openCreateForm()"
              [disabled]="loading"
            >
              Nueva serie
            </button>
          </div>
        }
      </header>

      @if (!fiscalIssuanceAvailable) {
        <p class="ui-alert ui-alert--warning" role="note">{{ fiscalConfigurationNotice }}</p>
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

      <section class="environment-strip" aria-label="Estado por ambiente">
        <span class="env-chip env-chip--local"><strong>LOCAL:</strong> simulacion local.</span>
        <span class="env-chip env-chip--beta"><strong>BETA:</strong> sandbox/mock.</span>
        <span class="env-chip env-chip--prod"><strong>PROD:</strong> produccion bloqueada.</span>
      </section>

      @if (showForm) {
        <section class="form-section">
          <header class="section-head">
            <h2>{{ editingId ? "Editar serie" : "Nueva serie" }}</h2>
            @if (editingContext) {
              <p class="ui-page-description">
                Editando serie {{ editingContext.series }} / ambiente {{ editingContext.environment }}.
              </p>
            }
          </header>

          <form
            [formGroup]="form"
            class="form-grid form-grid--two"
            (ngSubmit)="submit()"
          >
            <label class="field">
              <span>Tipo documento *</span>
              <select formControlName="documentType">
                @for (type of documentTypes; track type) {
                  <option [value]="type">
                    {{ typeLabel(type) }}
                  </option>
                }
              </select>
              <small
                class="field-help"
                [ngClass]="{ 'field-help--error': isInvalid('documentType') }"
              >
                {{ isInvalid("documentType") ? "Selecciona el tipo de comprobante." : " " }}
              </small>
            </label>

            <label class="field">
              <span>Serie *</span>
              <input
                type="text"
                maxlength="4"
                formControlName="series"
                placeholder="F001 o B001"
              />
              <small
                class="field-help"
                [ngClass]="{ 'field-help--error': isInvalid('series') || seriesPatternInvalid() }"
              >
                {{
                  isInvalid("series") || seriesPatternInvalid()
                    ? seriesValidationMessage()
                    : "Formato esperado por tipo: F### o B###."
                }}
              </small>
            </label>

            <label class="field">
              <span>Proximo correlativo *</span>
              <input
                type="number"
                min="1"
                step="1"
                formControlName="currentNumber"
              />
              <small
                class="field-help"
                [ngClass]="{ 'field-help--error': isInvalid('currentNumber') }"
              >
                {{
                  isInvalid("currentNumber")
                    ? "El proximo correlativo debe ser mayor o igual que 1."
                    : "Es el siguiente numero que se emitira para esta serie."
                }}
              </small>
            </label>

            <label class="field">
              <span>Ambiente *</span>
              <select formControlName="environment">
                @for (env of environments; track env) {
                  <option [value]="env">
                    {{ env }}
                  </option>
                }
              </select>
              <small
                class="field-help"
                [ngClass]="{ 'field-help--error': isInvalid('environment') }"
              >
                {{ isInvalid("environment") ? "Selecciona un ambiente." : "Define donde se usara la serie." }}
              </small>
            </label>

            <label class="field field--inline full">
              <input type="checkbox" formControlName="active" />
              <span>Serie activa</span>
            </label>

            <div class="form-actions full">
              <button
                type="button"
                class="ui-button ui-button--secondary"
                  (click)="closeForm()"
                  [disabled]="loading"
                >
                  Cancelar
                </button>
              <button
                type="submit"
                class="ui-button ui-button--primary"
                [disabled]="loading || !canManage"
              >
                {{ loading ? "Guardando..." : submitLabel }}
              </button>
            </div>
          </form>
        </section>
      }

      <section class="data-section">
        <header class="section-head">
          <h2>Series registradas</h2>
        </header>

        <div class="filters-grid">
          <label class="field">
            <span>Tipo</span>
            <select [value]="typeFilter" (change)="onTypeFilterChange($any($event.target).value)">
              <option value="ALL">Todos</option>
              @for (type of documentTypes; track type) {
                <option [value]="type">
                  {{ typeLabel(type) }}
                </option>
              }
            </select>
          </label>
          <label class="field">
            <span>Ambiente</span>
            <select [value]="environmentFilter" (change)="onEnvironmentFilterChange($any($event.target).value)">
              <option value="ALL">Todos</option>
              @for (env of environments; track env) {
                <option [value]="env">
                  {{ env }}
                </option>
              }
            </select>
          </label>
          <label class="field">
            <span>Estado</span>
            <select [value]="statusFilter" (change)="onStatusFilterChange($any($event.target).value)">
              <option value="ALL">Todos</option>
              <option value="ACTIVE">Vigentes</option>
              <option value="INACTIVE">Historicas</option>
            </select>
          </label>
        </div>

        <section class="series-group">
          <h3>Series vigentes</h3>
          <div class="ui-table-wrapper">
            <table class="ui-table series-table">
              <thead>
                <tr>
                  <th>Tipo</th>
                  <th>Serie</th>
                  <th>Proximo correlativo</th>
                  <th>Ambiente</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                @for (series of activeRows; track series.id) {
                  <tr>
                    <td>
                      <span
                        class="ui-badge type-badge"
                        [ngClass]="
                          series.documentType === 'INVOICE'
                            ? 'type-badge--invoice'
                            : 'type-badge--receipt'
                        "
                      >
                        {{ typeLabel(series.documentType) }}
                      </span>
                    </td>
                    <td><strong>{{ series.series }}</strong></td>
                    <td>{{ formatNumber(series.currentNumber) }}</td>
                    <td>{{ series.environment }}</td>
                    <td>
                      <span class="ui-badge ui-badge--success">ACTIVA</span>
                    </td>
                    <td>
                      <div class="row-actions">
                        <button
                          type="button"
                          class="ui-button ui-button--secondary action-btn"
                          (click)="edit(series)"
                          [disabled]="!canManage"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          class="ui-button ui-button--danger action-btn"
                          (click)="deactivate(series)"
                          [disabled]="!canManage || loading"
                        >
                          Desactivar
                        </button>
                      </div>
                    </td>
                  </tr>
                }
                @if (!loading && activeRows.length === 0) {
                  <tr>
                    <td colspan="6" class="ui-table__empty">
                      <div class="ui-empty-state">
                        No hay series vigentes con los filtros seleccionados.
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="series-group series-group--secondary">
          <div class="history-head">
            <h3>Series historicas</h3>
            <button
              type="button"
              class="ui-button ui-button--secondary action-btn"
              (click)="toggleHistorical()"
            >
              {{ showHistorical ? "Ocultar" : "Mostrar" }}
            </button>
          </div>
          <p class="ui-page-description">
            Una serie inactiva conserva la trazabilidad de comprobantes
            emitidos.
          </p>
          @if (showHistorical) {
            <div class="ui-table-wrapper">
              <table class="ui-table series-table">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Serie</th>
                    <th>Proximo correlativo</th>
                    <th>Ambiente</th>
                    <th>Estado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  @for (series of inactiveRows; track series.id) {
                    <tr>
                      <td>
                        <span
                          class="ui-badge type-badge"
                          [ngClass]="
                            series.documentType === 'INVOICE'
                              ? 'type-badge--invoice'
                              : 'type-badge--receipt'
                          "
                        >
                          {{ typeLabel(series.documentType) }}
                        </span>
                      </td>
                      <td><strong>{{ series.series }}</strong></td>
                      <td>{{ formatNumber(series.currentNumber) }}</td>
                      <td>{{ series.environment }}</td>
                      <td>
                        <span class="ui-badge ui-badge--neutral">INACTIVA</span>
                      </td>
                      <td>
                        <div class="row-actions">
                          <button
                            type="button"
                            class="ui-button ui-button--secondary action-btn"
                            (click)="edit(series)"
                            [disabled]="!canManage"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            class="ui-button ui-button--primary action-btn"
                            (click)="activate(series)"
                            [disabled]="!canManage || loading"
                          >
                            Activar
                          </button>
                        </div>
                      </td>
                    </tr>
                  }
                  @if (!loading && inactiveRows.length === 0) {
                    <tr>
                      <td colspan="6" class="ui-table__empty">
                        <div class="ui-empty-state">
                          No hay series historicas con los filtros seleccionados.
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </section>
      </section>
    </section>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .billing-series-page {
        padding: var(--space-5);
        display: grid;
        gap: var(--space-4);
      }

      h2 {
        margin: 0;
        font-size: 1.05rem;
      }

      .mode-badge {
        background: #dbeafe;
        color: var(--color-info);
        font-weight: 700;
      }

      .mode-badge--edit {
        background: #ede9fe;
        color: #6d28d9;
      }

      .page-copy {
        display: grid;
        gap: 0.2rem;
      }

      .head-actions {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        flex-wrap: wrap;
      }

      .page-copy-line {
        margin: 0;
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

      .environment-strip {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
      }

      .env-chip {
        border-radius: 999px;
        padding: 0.35rem 0.65rem;
        font-size: var(--font-size-xs);
        border: 1px solid var(--color-border-default);
        white-space: nowrap;
      }

      .env-chip--local {
        background: rgba(59, 130, 246, 0.12);
        color: #93c5fd;
        border-color: rgba(59, 130, 246, 0.25);
      }

      .env-chip--beta {
        background: rgba(16, 185, 129, 0.12);
        color: #6ee7b7;
        border-color: rgba(16, 185, 129, 0.25);
      }

      .env-chip--prod {
        background: rgba(245, 158, 11, 0.12);
        color: #fcd34d;
        border-color: rgba(245, 158, 11, 0.25);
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

      .full {
        grid-column: 1 / -1;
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

      .field--inline {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
      }

      .field--inline span {
        font-size: var(--font-size-sm);
      }

      .field--inline input {
        width: auto;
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

      .series-table {
        min-width: 860px;
      }

      .filters-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(200px, 1fr));
        gap: var(--space-3);
      }

      .series-group {
        display: grid;
        gap: var(--space-2);
      }

      .series-group--secondary {
        border-top: 1px dashed var(--color-border-default);
        padding-top: var(--space-2);
      }

      .history-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
      }

      h3 {
        margin: var(--space-2) 0 0;
        font-size: 1rem;
      }

      .row-actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
      }

      .action-btn {
        padding: 0.4rem 0.65rem;
        font-size: var(--font-size-xs);
      }

      .type-badge {
        font-weight: 700;
      }

      .type-badge--invoice {
        background: #ede9fe;
        color: #6d28d9;
      }

      .type-badge--receipt {
        background: #dbeafe;
        color: var(--color-info);
      }

      .ui-badge--neutral {
        background: rgba(107, 114, 128, 0.12);
        color: #9ca3af;
        border: 1px solid rgba(107, 114, 128, 0.25);
      }

      .ui-badge--success {
        background: rgba(34, 197, 94, 0.12);
        color: #86efac;
        border: 1px solid rgba(34, 197, 94, 0.25);
      }

      .ui-button[disabled] {
        opacity: 0.55;
        cursor: not-allowed;
      }

      @media (max-width: 900px) {
        .billing-series-page {
          padding: var(--space-4);
        }

        .form-grid--two {
          grid-template-columns: 1fr;
        }

        .filters-grid {
          grid-template-columns: 1fr;
        }

        .form-actions {
          justify-content: flex-start;
        }

        .history-head {
          align-items: flex-start;
          flex-direction: column;
        }
      }

      @media (min-width: 1100px) {
        .page-copy-line {
          white-space: nowrap;
        }
      }
    `,
    ]
})
export class BillingSeriesPageComponent implements OnInit, OnDestroy {
  readonly environments = BILLING_ENVIRONMENTS;
  readonly documentTypes = ELECTRONIC_DOCUMENT_TYPES;

  readonly form = this.formBuilder.group({
    documentType: ["RECEIPT" as ElectronicDocumentType, Validators.required],
    series: ["", [Validators.required, Validators.maxLength(4)]],
    currentNumber: [1, [Validators.required, Validators.min(1)]],
    environment: ["LOCAL", Validators.required],
    active: [true],
  });

  canManage = false;
  seriesRows: BillingSeriesResponse[] = [];

  typeFilter: "ALL" | ElectronicDocumentType = "ALL";
  environmentFilter: "ALL" | (typeof BILLING_ENVIRONMENTS)[number] = "ALL";
  statusFilter: "ALL" | "ACTIVE" | "INACTIVE" = "ALL";

  editingId: number | null = null;
  private editingConcurrencyToken: string | null = null;
  private editingRow: Readonly<BillingSeriesResponse> | null = null;
  showForm = false;
  showHistorical = false;
  editingContext: { series: string; environment: string } | null = null;
  private readonly retired$ = new Subject<void>();
  private viewContext: HttpContext | null = null;
  private destroyed = false;
  private loadingSeries = false;
  private seriesLoaded = false;
  private intent: SeriesIntent | null = null;
  private draftRevision = 0;
  private readonly uncertainSeries = new Set<string>();
  private readonly recovery = inject(SeriesRecoveryService);
  private readonly fiscalIssuance = inject(FiscalIssuanceService);
  readonly fiscalConfigurationNotice = FISCAL_CONFIGURATION_NOTICE;
  get fiscalIssuanceAvailable(): boolean { return this.fiscalIssuance.integratedIssuanceAvailable(); }
  private verifiedActor: string | null = null;

  permissionMessage = "";
  errorMessage = "";
  successMessage = "";

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly billingSeriesService: BillingSeriesService,
    private readonly confirmDialogService: ConfirmDialogService,
  ) {}

  get loading(): boolean {
    return this.loadingSeries || this.intent?.dispatched === true;
  }

  get activeRows(): BillingSeriesResponse[] {
    return this.filteredRows.filter((row) => row.active);
  }

  get inactiveRows(): BillingSeriesResponse[] {
    return this.filteredRows.filter((row) => !row.active);
  }

  get filteredRows(): BillingSeriesResponse[] {
    return this.seriesRows.filter((row) => {
      if (this.typeFilter !== "ALL" && row.documentType !== this.typeFilter) {
        return false;
      }
      if (
        this.environmentFilter !== "ALL" &&
        row.environment !== this.environmentFilter
      ) {
        return false;
      }
      if (this.statusFilter === "ACTIVE" && !row.active) {
        return false;
      }
      if (this.statusFilter === "INACTIVE" && row.active) {
        return false;
      }
      return true;
    });
  }

  ngOnInit(): void {
    try {
      this.viewContext = createBoundAuthContext(this.authService.getSessionId());
    } catch {
      this.retireView("No se pudo validar la sesión. Vuelve a abrir Series.");
      return;
    }
    this.authService.credentialChanges$.pipe(takeUntil(this.retired$)).subscribe(() => this.ownsView());
    this.form.valueChanges.pipe(takeUntil(this.retired$)).subscribe(() => {
      if (this.intent && this.captureDraft() !== this.intent.draft) this.draftRevision++;
    });
    this.authService.me(this.viewContext).pipe(take(1), takeUntil(this.retired$)).subscribe({
      next: (user) => {
        if (!this.ownsView()) return;
        if (!Array.isArray(user?.roles) || !user.roles.includes("ADMIN")) {
          this.retireView("Solo ADMIN puede gestionar series de facturacion.");
          return;
        }
        this.canManage = true;
        this.verifiedActor = user.id;
        this.form.enable();
        this.restoreEditor(user.id);
        this.loadSeries();
        this.changeDetector.markForCheck();
      },
      error: () => {
        if (this.ownsView()) this.retireView("No se pudo validar permisos del usuario.");
        this.changeDetector.markForCheck();
      },
    });
  }

  @HostListener("window:storage", ["$event"])
  onStorageChange(event: StorageEvent): void {
    const owner = this.viewContext?.get(BOUND_AUTH_CREDENTIALS)?.sessionId;
    if (owner && event.storageArea === localStorage
      && (event.key === null || event.key === SESSION_MARKER_KEY)) {
      this.retireView("La sesión de Series cambió. Vuelve a abrir la pantalla.");
    }
  }

  ngOnDestroy(): void {
    this.saveEditor();
    this.destroyed = true;
    this.viewContext = null;
    this.retired$.next();
    this.retired$.complete();
  }

  get submitLabel(): string {
    return this.editingId ? "Actualizar serie" : "Crear serie";
  }

  openCreateForm(): void {
    if (!this.ownsView() || !this.canManage) return;
    this.draftRevision++;
    this.showForm = true;
    this.editingId = null;
    this.editingConcurrencyToken = null;
    this.editingRow = null;
    this.editingContext = null;
    this.form.reset({
      documentType: "RECEIPT",
      series: "",
      currentNumber: 1,
      environment: "LOCAL",
      active: true,
    });
  }

  isInvalid(controlName: string): boolean {
    const control = this.form.get(controlName);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  seriesPatternInvalid(): boolean {
    const seriesControl = this.form.controls.series;
    if (!(seriesControl.dirty || seriesControl.touched)) {
      return false;
    }

    return !this.isSeriesValid(
      this.form.controls.documentType.value,
      seriesControl.value,
    );
  }

  seriesValidationMessage(): string {
    const type = this.form.controls.documentType.value;
    return type === "INVOICE"
      ? "Para factura la serie debe cumplir F###."
      : "Para boleta la serie debe cumplir B###.";
  }

  async submit(): Promise<void> {
    if (!this.canPrepare() || !this.showForm) {
      return;
    }

    this.errorMessage = "";
    this.successMessage = "";

    const raw = this.form.getRawValue();
    if (this.form.invalid || !this.isSeriesValid(raw.documentType, raw.series)) {
      this.form.markAllAsTouched();
      return;
    }

    const payload: BillingSeriesRequest = {
      documentType: raw.documentType as ElectronicDocumentType,
      series: String(raw.series || "")
        .trim()
        .toUpperCase(),
      currentNumber: Number(raw.currentNumber),
      environment: raw.environment as any,
      active: !!raw.active,
    };

    const row = this.editingRow;
    const ifMatch = this.editingConcurrencyToken;
    if ((row?.id ?? null) !== this.editingId
      || (row && ifMatch !== this.billingSeriesService.concurrencyToken(row))) {
      this.errorMessage =
        "La serie está desactualizada. Vuelve a cargarla antes de editarla.";
      return;
    }

    const operation: SeriesOperation = row && ifMatch
      ? { kind: "update", row, ifMatch, payload: Object.freeze(payload) }
      : { kind: "create", row: null, ifMatch: null, payload: Object.freeze(payload) };
    await this.runIntent(operation, payload.active ? {
      title: row ? "Confirmar activacion de serie" : "Confirmar creacion de serie activa",
      description: `${this.seriesDescription(payload)}. La serie quedara vigente para su tipo y ambiente. Si ya existe otra activa en la misma combinacion, la operacion sera bloqueada.`,
      confirmText: row ? "Activar" : "Crear activa",
      cancelText: "Cancelar",
      variant: "warning",
    } : undefined);
  }

  edit(series: BillingSeriesResponse): void {
    if (!this.ownsView() || !this.canManage) return;
    this.draftRevision++;
    this.showForm = true;
    this.editingId = series.id;
    this.editingConcurrencyToken = this.billingSeriesService.concurrencyToken(series);
    this.editingRow = Object.freeze({ ...series });
    this.editingContext = {
      series: series.series,
      environment: series.environment,
    };
    this.form.patchValue({
      documentType: series.documentType,
      series: series.series,
      currentNumber: series.currentNumber,
      environment: series.environment,
      active: series.active,
    });
  }

  closeForm(): void {
    this.draftRevision++;
    this.showForm = false;
    this.editingId = null;
    this.editingConcurrencyToken = null;
    this.editingRow = null;
    this.editingContext = null;
    this.form.reset({
      documentType: "RECEIPT",
      series: "",
      currentNumber: 1,
      environment: "LOCAL",
      active: true,
    });
  }

  toggleHistorical(): void {
    this.showHistorical = !this.showHistorical;
  }

  async deactivate(series: BillingSeriesResponse): Promise<void> {
    if (!this.canPrepare() || !series.active) return;
    const row = Object.freeze({ ...series });
    await this.runIntent(
      { kind: "deactivate", row, ifMatch: this.billingSeriesService.concurrencyToken(row), payload: null },
      {
        title: "Desactivar serie",
        description: "Se desactivara la serie " + this.seriesIdentity(row) + ". La trazabilidad historica se conserva.",
        confirmText: "Desactivar",
        cancelText: "Cancelar",
        variant: "danger",
      },
    );
  }

  async activate(series: BillingSeriesResponse): Promise<void> {
    if (!this.canPrepare() || series.active) return;
    const row = Object.freeze({ ...series });
    const payload = Object.freeze({
      documentType: row.documentType,
      series: row.series,
      currentNumber: row.currentNumber,
      environment: row.environment,
      active: true,
    });
    await this.runIntent(
      { kind: "activate", row, ifMatch: this.billingSeriesService.concurrencyToken(row), payload },
      {
        title: "Activar serie historica",
        description: "Se activara la serie " + this.seriesDescription(payload)
          + ". Antes de usarla valida que el proximo correlativo sea mayor al ultimo emitido.",
        confirmText: "Activar",
        cancelText: "Cancelar",
        variant: "warning",
      },
    );
  }

  onTypeFilterChange(value: string): void {
    this.typeFilter = value === "ALL" ? "ALL" : (value as ElectronicDocumentType);
  }

  onEnvironmentFilterChange(value: string): void {
    this.environmentFilter = value === "ALL" ? "ALL" : (value as any);
  }

  onStatusFilterChange(value: string): void {
    this.statusFilter = value as "ALL" | "ACTIVE" | "INACTIVE";
  }

  formatNumber(value: number): string {
    return new Intl.NumberFormat("es-PE").format(value);
  }

  typeLabel(type: ElectronicDocumentType): string {
    return type === "INVOICE" ? "FACTURA" : "BOLETA";
  }

  private ownsView(): boolean {
    const owner = this.viewContext?.get(BOUND_AUTH_CREDENTIALS)?.sessionId;
    if (this.destroyed || !owner) return false;
    try {
      if (this.authService.getSessionId() === owner) return true;
    } catch {
      // Treat an unreadable credential like a replaced credential.
    }
    this.retireView("La sesión de Series cambió o no se pudo verificar. Vuelve a abrir la pantalla.");
    return false;
  }

  private retireView(message: string): void {
    this.saveEditor();
    this.viewContext = null;
    this.retired$.next();
    this.canManage = false;
    this.seriesRows = [];
    this.seriesLoaded = false;
    this.uncertainSeries.clear();
    this.showHistorical = false;
    this.closeForm();
    this.form.disable();
    this.successMessage = "";
    this.errorMessage = "";
    this.permissionMessage = message;
    this.changeDetector.markForCheck();
  }

  private saveEditor(): void {
    if (this.verifiedActor && this.showForm && this.authService.session().phase === 'reconnecting') {
      this.recovery.saveDraft(this.verifiedActor, { row: this.editingRow, value: this.form.getRawValue() });
    }
  }

  private restoreEditor(actor: string): void {
    for (const key of this.recovery.reviewKeys(actor) ?? []) this.uncertainSeries.add(key);
    const draft = this.recovery.takeDraft(actor);
    if (!draft) return;
    if (draft.row) this.edit(draft.row);
    else this.openCreateForm();
    this.form.patchValue(draft.value);
  }

  private canPrepare(): boolean {
    return this.ownsView() && this.canManage && !this.intent && !this.loadingSeries;
  }

  private ownsIntent(intent: SeriesIntent): boolean {
    return this.intent === intent && this.ownsView();
  }

  private captureDraft(): string {
    return JSON.stringify([
      this.showForm, this.editingId, this.editingConcurrencyToken, this.editingContext, this.form.getRawValue(),
    ]);
  }

  private sameDraft(intent: SeriesIntent): boolean {
    return this.draftRevision === intent.revision && this.captureDraft() === intent.draft;
  }

  private canDispatch(intent: SeriesIntent): boolean {
    if (!this.ownsIntent(intent) || !this.canManage || intent.dispatched) return false;
    const { row, ifMatch } = intent.operation;
    const current = row && this.seriesRows.find(({ id }) => id === row.id);
    if (!this.sameDraft(intent) || (row && (!current
      || this.billingSeriesService.concurrencyToken(current) !== ifMatch
      || current.documentType !== row.documentType || current.series !== row.series
      || current.environment !== row.environment || current.currentNumber !== row.currentNumber
      || current.active !== row.active))) {
      this.errorMessage = STALE_SERIES_INTENT;
      return false;
    }
    return true;
  }

  private async runIntent(operation: SeriesOperation, dialog?: ConfirmDialogOptions): Promise<void> {
    const context = this.viewContext;
    if (!context) return;
    this.errorMessage = "";
    this.successMessage = "";
    const intent: SeriesIntent = {
      operation, draft: this.captureDraft(), revision: this.draftRevision,
      dispatched: false, actor: null, outcomeKnown: false,
    };
    this.intent = intent;
    try {
      if (!this.canDispatch(intent)) return;
      const overlapsUncertainty = this.operationKeys(operation).some(key => this.uncertainSeries.has(key));
      if (overlapsUncertainty) {
        this.errorMessage = UNCERTAIN_SERIES;
        if (!this.seriesLoaded) {
          this.loadSeries(true);
          return;
        }
        dialog = {
          title: "Confirmar nuevo intento de serie",
          description: UNCERTAIN_SERIES
            + " Confirma solo después de revisar el resultado anterior.\n\n"
            + (dialog?.description ?? (operation.kind === "create" ? "Crear serie inactiva: " : "Actualizar serie como inactiva: ")
              + this.seriesDescription(operation.kind === "deactivate" ? operation.row : operation.payload)),
          confirmText: "Confirmar nuevo intento",
          cancelText: "Cancelar",
          variant: dialog?.variant ?? "warning",
        };
      }

      const confirmed = from(dialog ? this.confirmDialogService.confirm(dialog) : [true]);
      const result = await lastValueFrom(confirmed.pipe(
        switchMap(ok => ok && this.canDispatch(intent) ? this.authService.me(context).pipe(take(1)) : EMPTY),
        switchMap(profile => {
          if (!Array.isArray(profile?.roles) || !profile.roles.includes("ADMIN")) {
            if (this.ownsIntent(intent)) {
              this.retireView("La sesión actual ya no tiene permiso para gestionar series de facturacion.");
            }
            return EMPTY;
          }
          if (!this.canDispatch(intent)) return EMPTY;
          intent.actor = profile.id;
          intent.dispatched = true;
          return this.sendSeriesOperation(operation, context).pipe(tap({
            next: accepted => { intent.outcomeKnown = accepted; },
            error: error => {
              intent.outcomeKnown = error instanceof BoundAuthSessionError
                || (error instanceof HttpErrorResponse && [400, 401, 403, 404, 409, 412, 422, 428].includes(error.status));
            },
          }));
        }),
        takeUntil(this.retired$),
      ), { defaultValue: undefined });
      if (result === undefined || !this.ownsIntent(intent)) return;
      if (result) this.handleSeriesSuccess(intent);
      else this.markUncertain(operation);
    } catch (error) {
      if (this.ownsIntent(intent)) this.handleSeriesFailure(intent, error);
    } finally {
      if (intent.dispatched && intent.actor && !intent.outcomeKnown) {
        this.recovery.recordUncertain(intent.actor, this.operationKeys(operation));
      }
      if (this.intent === intent) {
        this.intent = null;
        this.changeDetector.markForCheck();
      }
    }
  }

  private sendSeriesOperation(operation: SeriesOperation, context: HttpContext) {
    if (operation.kind === "deactivate") {
      return this.billingSeriesService.deactivate(operation.row.id, operation.ifMatch, context)
        .pipe(map(response => response?.body === null));
    }
    const response$ = operation.kind === "create"
      ? this.billingSeriesService.create(operation.payload, context)
      : this.billingSeriesService.update(operation.row.id, operation.payload, operation.ifMatch, context)
        .pipe(map(response => response?.body));
    return response$.pipe(map(body => {
      const payload = operation.payload;
      return !!body && Number.isSafeInteger(body.id) && body.id > 0
        && Number.isSafeInteger(body.version) && body.version >= 0
        && (!operation.row || body.id === operation.row.id)
        && body.documentType === payload.documentType && body.series === payload.series
        && body.environment === payload.environment && body.active === payload.active
        && body.currentNumber === payload.currentNumber;
    }));
  }

  private seriesIdentity(series: BillingSeriesRequest): string {
    return series.series + " (" + this.typeLabel(series.documentType) + " - " + series.environment + ")";
  }

  private seriesDescription(series: BillingSeriesRequest): string {
    return this.seriesIdentity(series) + ". Próximo correlativo: " + series.currentNumber;
  }

  private operationKeys({ row, payload }: SeriesOperation): string[] {
    // A new version or correlativo does not make a lost response attributable.
    const keys = row ? ["id:" + row.id, this.fiscalKey(row)] : [];
    if (payload) keys.push(this.fiscalKey(payload));
    return keys;
  }

  private fiscalKey({ documentType, series, environment }: BillingSeriesRequest): string {
    return JSON.stringify([documentType, series, environment]);
  }

  private markUncertain(operation: SeriesOperation): void {
    this.operationKeys(operation).forEach(key => this.uncertainSeries.add(key));
    const target = operation.kind === "deactivate" ? operation.row : operation.payload;
    this.errorMessage = this.seriesIdentity(target) + ". " + UNCERTAIN_SERIES;
    this.loadSeries(true);
  }

  private handleSeriesSuccess(intent: SeriesIntent): void {
    const { operation } = intent;
    const formOperation = operation.kind === "create" || operation.kind === "update";
    const sameDraft = this.sameDraft(intent);
    if (formOperation && sameDraft) this.closeForm();
    const messages = {
      create: "Serie creada correctamente.",
      update: "Serie actualizada correctamente.",
      activate: "Serie " + operation.row?.series + " activada.",
      deactivate: "Serie " + operation.row?.series + " desactivada.",
    };
    this.errorMessage = "";
    const target = operation.kind === "deactivate" ? operation.row : operation.payload;
    this.successMessage = messages[operation.kind] + " " + this.seriesIdentity(target) + "."
      + (formOperation && !sameDraft && this.showForm ? " El borrador actual quedó sin enviar." : "");
    this.loadSeries();
  }

  private handleSeriesFailure(intent: SeriesIntent, error: unknown): void {
    if (error instanceof BoundAuthSessionError) {
      this.retireView("La sesión de Series cambió o no se pudo verificar. Vuelve a abrir la pantalla.");
      return;
    }
    if (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403)) {
      this.retireView("No se pudo autorizar esta operación. Vuelve a abrir Series con una sesión válida.");
      return;
    }
    if (!intent.dispatched) {
      this.errorMessage = "No se pudo verificar el permiso vigente. Revisa los datos antes de volver a intentarlo.";
      return;
    }
    const { operation } = intent;
    const target = operation.kind === "deactivate" ? operation.row : operation.payload;
    if (this.isConcurrencyPreconditionError(error)) {
      if (operation.kind === "update" && this.sameDraft(intent)) this.closeForm();
      this.errorMessage = this.seriesIdentity(target) + ". " + this.concurrencyPreconditionMessage(error);
      this.loadSeries(true);
      return;
    }
    if (error instanceof HttpErrorResponse && [400, 404, 409, 422].includes(error.status)) {
      const fallback = operation.kind === "deactivate" ? "No se pudo desactivar la serie."
        : operation.kind === "activate" ? "No se pudo activar la serie." : "No se pudo guardar la serie.";
      this.errorMessage = this.seriesIdentity(target) + ". " + this.toOperationalSeriesError(error, fallback);
      return;
    }
    this.markUncertain(intent.operation);
  }

  private loadSeries(preserveError = false): void {
    const context = this.viewContext;
    if (!context || !this.ownsView() || !this.canManage || this.loadingSeries) return;
    this.loadingSeries = true;
    this.seriesLoaded = false;
    if (!preserveError) this.errorMessage = "";
    this.billingSeriesService.list(context).pipe(
      take(1),
      takeUntil(this.retired$),
      finalize(() => {
        this.loadingSeries = false;
        if (this.viewContext === context) this.changeDetector.markForCheck();
      }),
    ).subscribe({
      next: rows => {
        if (!this.ownsView()) return;
        if (Array.isArray(rows)) {
          this.seriesRows = rows;
          this.seriesLoaded = true;
        } else if (!preserveError) this.errorMessage = "No se pudo cargar las series.";
      },
      error: (error: unknown) => {
        if (!this.ownsView()) return;
        if (error instanceof BoundAuthSessionError) {
          this.retireView("La sesión de Series cambió o no se pudo verificar. Vuelve a abrir la pantalla.");
        } else if (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403)) {
          this.retireView("No se pudo autorizar la lectura. Vuelve a abrir Series con una sesión válida.");
        } else if (!preserveError) {
          this.errorMessage = this.toOperationalSeriesError(error, "No se pudo cargar las series.");
        }
      },
    });
  }

  private toOperationalSeriesError(error: unknown, fallback: string): string {
    if (this.isConcurrencyPreconditionError(error)) {
      return this.concurrencyPreconditionMessage(error);
    }
    if (error instanceof HttpErrorResponse && error.status === 409) {
      const detail = String((error.error && (error.error.message || error.error)) || "");
      if (
        detail.includes("Ya existe una serie activa") ||
        detail.includes("active")
      ) {
        return "Conflicto operativo: ya existe una serie vigente para ese tipo y ambiente. Desactiva la actual antes de activar otra.";
      }
      if (
        detail.includes("proximo correlativo") ||
        detail.includes("correlativo") ||
        detail.includes("maxIssued")
      ) {
        return "Conflicto operativo: el proximo correlativo no es valido. Debe ser mayor al ultimo comprobante emitido de la serie.";
      }
    }
    return toHttpErrorMessage(error, fallback);
  }

  private isConcurrencyPreconditionError(error: unknown): boolean {
    return error instanceof HttpErrorResponse && (error.status === 412 || error.status === 428);
  }

  private concurrencyPreconditionMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 428) {
      return "No se pudo verificar la versión vigente de la serie. Tus cambios no fueron guardados. Revisa la información actual antes de intentarlo nuevamente.";
    }
    return "La serie fue modificada por otro usuario o proceso desde que la cargaste. Tus cambios no fueron guardados. Revisa la información actual antes de intentarlo nuevamente.";
  }

  private isSeriesValid(
    type: ElectronicDocumentType | null,
    series: unknown,
  ): boolean {
    const value = String(series ?? "")
      .trim()
      .toUpperCase();

    if (!value || !type) {
      return false;
    }

    if (type === "INVOICE") {
      return /^F\d{3}$/.test(value);
    }

    return /^B\d{3}$/.test(value);
  }
}

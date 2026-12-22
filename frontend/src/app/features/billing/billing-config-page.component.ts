import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnDestroy, OnInit, inject, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { catchError, forkJoin, of } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import {
  BILLING_ENVIRONMENTS,
  BillingEnvironment,
  BillingSeriesResponse,
  CompanyBillingProfileRequest,
  CompanyBillingProfileResponse,
} from "./data/billing.models";
import { BillingSeriesService } from "./data/billing-series.service";
import { FISCAL_CONFIGURATION_NOTICE, FiscalIssuanceService } from "./data/fiscal-issuance.service";
import { sensitiveAction } from "../../shared/security/sensitive-action";
import { ConfirmationDialogComponent } from "../../shared/security/confirmation-dialog.component";
import { ProfileSlot, CompanyBillingProfileService } from "./data/company-billing-profile.service";
import { toHttpErrorMessage } from "./data/http-error-message";

interface BillingProfileExtras {
  tradeName: string;
  ubigeo: string;
  department: string;
  province: string;
  district: string;
}

@Component({
    selector: "app-billing-config-page",
    imports: [CommonModule, ReactiveFormsModule, RouterLink, ConfirmationDialogComponent],
    template: `
    @if (!initialLoading || showInitialLoader) {
      <section class="ui-card billing-config-page">
        @if (initialLoading && showInitialLoader) {
          <div class="initial-loader">
            <h2 class="ui-page-title">Configuracion tributaria</h2>
            <p class="ui-page-description">
              Cargando configuracion tributaria...
            </p>
            <p class="ui-page-description ui-muted">
              Estamos validando perfiles y series por ambiente.
            </p>
          </div>
        }

        @if (!initialLoading && !initialLoaded) {
          @if (initialLoadError) {
            <p class="ui-alert ui-alert--error">
              {{ initialLoadError }}
            </p>
          }
          <div class="form-actions form-actions--start">
            <button
              type="button"
              class="ui-button ui-button--secondary"
              (click)="retryInitialLoad()"
            >
              Recargar
            </button>
          </div>
        }

        @if (initialLoaded) {
          <header class="ui-page-head">
            <div>
              <h1 class="ui-page-title">Configuracion tributaria</h1>
              <p class="ui-page-description">
                Configura los datos fiscales usados para emitir comprobantes electronicos por ambiente.
              </p>
              <p class="ui-page-description">
                Cada ambiente requiere un perfil activo y series compatibles.
              </p>
            </div>
            <span class="ui-badge env-badge">
              {{ form.controls.environment.value || "LOCAL" }}
            </span>
          </header>

          @if (!fiscalIssuanceAvailable) {
            <p class="ui-alert ui-alert--warning" role="note">{{ fiscalConfigurationNotice }}</p>
          }

          <section class="summary-grid">
            @for (env of environments; track env) {
              <article class="summary-card">
                <h2>{{ env }}</h2>
                <div class="kv-row"><span class="label">Perfil</span><strong>{{ profileStatusLabel(env) }}</strong></div>
                <div class="kv-row"><span class="label">Series activas</span><strong>{{ activeSeriesCount(env) }}</strong></div>
                <div class="kv-row"><span class="label">Firma</span><strong>{{ signatureStatusLabel(env) }}</strong></div>
                <div class="kv-row"><span class="label">Proveedor</span><strong>{{ providerStatusLabel(env) }}</strong></div>
                <div class="kv-row"><span class="label">Estado</span><strong>{{ environmentReadinessLabel(env) }}</strong></div>
              </article>
            }
          </section>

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

          @if (flow.pending() && !flow.waiting()) {
            <div role="alert" class="ui-alert ui-alert--error">
              {{ flow.error() || "Hay un guardado pendiente de verificación." }} Referencia {{ flow.pending()?.id }}
              <button type="button" class="ui-button ui-button--secondary" (click)="verifySave()">Verificar guardado</button>
            </div>
          }
          @if (!slots[selectedEnvironment] && !loading) {
            <p class="ui-alert ui-alert--error" role="alert">No se pudo verificar el perfil. Recarga los datos antes de guardar.</p>
          }
          @if (review; as r) {
            <app-sensitive-dialog [title]="r.slot.profile ? 'Actualizar perfil tributario' : 'Crear perfil tributario'"
              label="Confirmar guardado" [busy]="flow.waiting()" [error]="flow.error()"
              (verified)="save($event)" (cancelled)="review = null; flow.error.set('')">
              <p><strong>{{ r.payload.environment }} · {{ r.payload.legalName }}</strong><br>RUC {{ r.payload.ruc }}</p>
              <p>{{ r.payload.fiscalAddress }}</p>
              @if (r.slot.profile; as before) {
                <p>Datos actuales: {{ before.legalName }} · {{ before.ruc }} · {{ before.fiscalAddress }}</p>
              }
              <p>El perfil quedará {{ r.payload.active ? "activo" : "inactivo" }}.</p>
              <p>{{ r.references ? "Se actualizarán las referencias indicadas." : "No se reemplazarán referencias de secretos." }}</p>
            </app-sensitive-dialog>
          }
          <form [formGroup]="form" class="form-layout" (ngSubmit)="submit()">
            <section class="form-section">
              <header class="section-head">
                <h2>Ambiente y estado</h2>
              </header>

              <div class="form-grid form-grid--two">
                <label class="field">
                  <span>Ambiente *</span>
                  <select
                    formControlName="environment"
                    (change)="onEnvironmentChanged()"
                  >
                    @for (env of environments; track env) {
                      <option [value]="env">
                        {{ env }}
                      </option>
                    }
                  </select>
                </label>

                <label class="field field--inline">
                  <input type="checkbox" formControlName="active" />
                  <span>Perfil activo</span>
                </label>
              </div>

              @if (selectedEnvironment === 'LOCAL') {
                <p class="ui-alert ui-alert--info">
                  Este perfil se usara para comprobantes emitidos con series LOCAL. El envio es simulado y no representa transmision tributaria real.
                </p>
              }
              @if (selectedEnvironment === 'BETA') {
                <p class="ui-alert ui-alert--info">
                  Este perfil se usara para comprobantes emitidos con series BETA. Usalo para pruebas controladas/sandbox.
                </p>
              }
              @if (selectedEnvironment === 'PROD') {
                <p class="ui-alert ui-alert--warning">
                  Produccion esta bloqueada hasta configurar firma XML real y proveedor tributario real. No se enviaran comprobantes reales en esta fase.
                </p>
              }
              @if (hasActiveSeriesWithoutProfile(selectedEnvironment)) {
                <p class="ui-alert ui-alert--warning">
                  Hay series activas en este ambiente, pero falta un perfil tributario activo. La emision fallara hasta crear o activar el perfil.
                </p>
              }
            </section>

            <section class="form-section">
              <header class="section-head">
                <h2>Datos de empresa</h2>
              </header>

              <div class="form-grid form-grid--two">
                <label class="field">
                  <span>RUC de empresa *</span>
                  <input type="text" maxlength="11" formControlName="ruc" (input)="digitsOnly('ruc', 11)" />
                  <small class="field-help" [ngClass]="{ 'field-help--error': isInvalid('ruc') }">
                    {{ isInvalid("ruc") ? "El RUC debe tener 11 digitos." : " " }}
                  </small>
                </label>

                <label class="field">
                  <span>Razon social *</span>
                  <input type="text" maxlength="180" formControlName="legalName" />
                  <small class="field-help" [ngClass]="{ 'field-help--error': isInvalid('legalName') }">
                    {{ isInvalid("legalName") ? "Completa la razon social." : " " }}
                  </small>
                </label>

                <label class="field full">
                  <span>Nombre comercial</span>
                  <input type="text" maxlength="180" formControlName="tradeName" />
                </label>
              </div>
            </section>

            <section class="form-section">
              <header class="section-head">
                <h2>Direccion fiscal</h2>
              </header>

              <div class="form-grid form-grid--two">
                <label class="field full">
                  <span>Direccion fiscal *</span>
                  <input
                    type="text"
                    maxlength="240"
                    formControlName="fiscalAddress"
                  />
                  <small class="field-help" [ngClass]="{ 'field-help--error': isInvalid('fiscalAddress') }">
                    {{ isInvalid("fiscalAddress") ? "Completa la direccion fiscal." : " " }}
                  </small>
                </label>

                <label class="field">
                  <span>Ubigeo</span>
                  <input type="text" maxlength="6" formControlName="ubigeo" (input)="digitsOnly('ubigeo', 6)" />
                  <small class="field-help" [ngClass]="{ 'field-help--error': isInvalid('ubigeo') }">
                    {{ isInvalid("ubigeo") ? "El ubigeo debe tener 6 digitos." : " " }}
                  </small>
                </label>

                <label class="field">
                  <span>Departamento</span>
                  <input type="text" maxlength="120" formControlName="department" />
                  <small class="field-help" aria-hidden="true">&nbsp;</small>
                </label>

                <label class="field">
                  <span>Provincia</span>
                  <input type="text" maxlength="120" formControlName="province" />
                  <small class="field-help" aria-hidden="true">&nbsp;</small>
                </label>

                <label class="field">
                  <span>Distrito</span>
                  <input type="text" maxlength="120" formControlName="district" />
                  <small class="field-help" aria-hidden="true">&nbsp;</small>
                </label>
              </div>
            </section>

            <section class="form-section">
              <header class="section-head">
                <h2>Referencias fiscales</h2>
              </header>

              <div class="form-grid form-grid--two">
                <label class="field full">
                  <span>Alias del certificado</span>
                  <input
                    type="text"
                    maxlength="120"
                    formControlName="certificateAlias"
                    placeholder="prod-certificate-empresa"
                  />
                  <small class="field-help">
                    Metadata segura visible. No pegues rutas locales ni certificados.
                  </small>
                </label>

                <label class="field">
                  <span>Proveedor de secretos</span>
                  <input
                    type="text"
                    maxlength="60"
                    formControlName="secretProvider"
                    placeholder="VAULT"
                  />
                  <small class="field-help">Codigo del proveedor. Ejemplo: VAULT.</small>
                </label>

                <label class="field full">
                  <span>Referencia del certificado</span>
                  <input
                    type="text"
                    maxlength="300"
                    formControlName="certificateSecretRef"
                    placeholder="vault://billing/prod/certificate"
                  />
                  <small class="field-help">
                    Referencia write-only al material del certificado. Dejalo vacio al actualizar para conservar la referencia actual.
                  </small>
                </label>

                <label class="field full">
                  <span>Referencia de contrasena del certificado</span>
                  <input
                    type="text"
                    maxlength="300"
                    formControlName="certificatePasswordSecretRef"
                    placeholder="vault://billing/prod/certificate-password"
                  />
                  <small class="field-help">
                    Guarda solo la referencia administrada, nunca la contrasena real.
                  </small>
                </label>

                <label class="field full">
                  <span>Referencia de credenciales del proveedor fiscal</span>
                  <input
                    type="text"
                    maxlength="300"
                    formControlName="providerSecretRef"
                    placeholder="vault://billing/prod/provider"
                  />
                  <small class="field-help">
                    Referencia write-only para credenciales PSE/OSE/SUNAT futuras. No configura envio real en esta fase.
                  </small>
                </label>
              </div>

              @if (selectedEnvironment === 'LOCAL' || selectedEnvironment === 'BETA') {
                <p class="ui-alert ui-alert--info">
                  En Local/Beta puedes trabajar con simulacion. Las referencias pueden quedar vacias si no se realizara firma real.
                </p>
              }
              @if (selectedEnvironment === 'PROD') {
                <p class="ui-alert ui-alert--warning">
                  En Produccion se requieren referencias seguras para certificado, contrasena y proveedor. El envio productivo sigue bloqueado hasta implementar firma y proveedor reales.
                </p>
              }
            </section>

            <div class="form-actions">
              <button
                type="button"
                class="ui-button ui-button--secondary"
                (click)="loadProfile()"
                [disabled]="loading || !canEdit"
              >
                Recargar
              </button>
              <a class="ui-button ui-button--secondary" [routerLink]="['/facturacion/series']">
                Ver series de este ambiente
              </a>
              <button
                type="submit"
                class="ui-button ui-button--primary"
                [disabled]="loading || !canEdit || !slots[selectedEnvironment] || !!flow.pending()"
              >
                {{ loading ? "Guardando..." : saveButtonLabel }}
              </button>
            </div>
          </form>
        }
      </section>
    }
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .billing-config-page {
        padding: var(--space-5);
        display: grid;
        gap: var(--space-4);
      }

      h2 {
        margin: 0;
        font-size: 1.05rem;
      }

      .env-badge {
        background: #ede9fe;
        color: #6d28d9;
        font-weight: 700;
      }

      .initial-loader {
        padding: var(--space-6) var(--space-4);
        text-align: center;
        display: grid;
        gap: var(--space-2);
        justify-items: center;
      }

      .summary-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(220px, 1fr));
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

      .label {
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

      .form-section {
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
        min-height: 42px;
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

      .form-actions--start {
        justify-content: flex-start;
      }

      .ui-button[disabled] {
        opacity: 0.55;
        cursor: not-allowed;
      }

      @media (max-width: 900px) {
        .billing-config-page {
          padding: var(--space-4);
        }

        .summary-grid {
          grid-template-columns: 1fr;
        }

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
export class BillingConfigPageComponent implements OnInit, OnDestroy {
  readonly environments = BILLING_ENVIRONMENTS;

  readonly form = this.formBuilder.group({
    ruc: ["", [Validators.required, Validators.pattern(/^\d{11}$/)]],
    legalName: ["", [Validators.required, Validators.maxLength(180)]],
    tradeName: ["", Validators.maxLength(180)],
    fiscalAddress: ["", [Validators.required, Validators.maxLength(240)]],
    ubigeo: ["", [Validators.maxLength(6), Validators.pattern(/^$|^\d{6}$/)]],
    department: ["", Validators.maxLength(120)],
    province: ["", Validators.maxLength(120)],
    district: ["", Validators.maxLength(120)],
    environment: ["LOCAL" as BillingEnvironment, Validators.required],
    certificateSecretRef: ["", Validators.maxLength(300)],
    certificatePasswordSecretRef: ["", Validators.maxLength(300)],
    providerSecretRef: ["", Validators.maxLength(300)],
    certificateAlias: ["", Validators.maxLength(120)],
    secretProvider: ["", Validators.maxLength(60)],
    active: [true],
  });

  canEdit = false;
  loading = false;
  initialLoading = true;
  initialLoaded = false;
  initialLoadError = "";
  showInitialLoader = false;

  readonly flow = sensitiveAction("profile");
  readonly slots: Partial<Record<BillingEnvironment, ProfileSlot | null>> = {};
  review: { payload: CompanyBillingProfileRequest; slot: ProfileSlot; extras: BillingProfileExtras; references: boolean } | null = null;
  private currentProfile: CompanyBillingProfileResponse | null = null;
  private readonly profilesByEnvironment: Record<
    BillingEnvironment,
    CompanyBillingProfileResponse | null
  > = {
    LOCAL: null,
    BETA: null,
    PROD: null,
  };
  private seriesRows: BillingSeriesResponse[] = [];
  private initialLoaderTimer: number | null = null;

  permissionMessage = "";
  errorMessage = "";
  successMessage = "";

  private readonly fiscalIssuance = inject(FiscalIssuanceService);
  readonly fiscalConfigurationNotice = FISCAL_CONFIGURATION_NOTICE;
  get fiscalIssuanceAvailable(): boolean { return this.fiscalIssuance.integratedIssuanceAvailable(); }

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly profileService: CompanyBillingProfileService,
    private readonly billingSeriesService: BillingSeriesService,
  ) {}

  ngOnInit(): void {
    this.startInitialLoad();
  }

  ngOnDestroy(): void {
    this.review = null;
    if (this.initialLoaderTimer) {
      window.clearTimeout(this.initialLoaderTimer);
      this.initialLoaderTimer = null;
    }
  }

  private startInitialLoad(): void {
    this.form.disable();
    this.initialLoading = true;
    this.initialLoaded = false;
    this.initialLoadError = "";
    this.showInitialLoader = false;

    if (this.initialLoaderTimer) {
      window.clearTimeout(this.initialLoaderTimer);
      this.initialLoaderTimer = null;
    }

    this.initialLoaderTimer = window.setTimeout(() => {
      if (this.initialLoading) {
        this.showInitialLoader = true;
        this.changeDetector.markForCheck();
      }
    }, 280);

    this.authService.me(this.flow.context()).subscribe({
      next: (user) => {
        if (!this.flow.current()) return;
        this.canEdit = user.roles.includes("ADMIN");

        if (!this.canEdit) {
          this.permissionMessage =
            "Solo ADMIN puede editar configuracion tributaria.";
          this.form.disable();
          this.finishInitialLoad();
          this.changeDetector.markForCheck();
          return;
        }

        this.form.enable();
        this.loadProfile(true);
        this.changeDetector.markForCheck();
      },
      error: () => {
        this.initialLoadError = "No se pudo validar permisos del usuario.";
        this.form.disable();
        this.initialLoading = false;
        this.initialLoaded = false;
        this.showInitialLoader = false;
        if (this.initialLoaderTimer) {
          window.clearTimeout(this.initialLoaderTimer);
          this.initialLoaderTimer = null;
        }
        this.changeDetector.markForCheck();
      },
    });
  }

  get saveButtonLabel(): string {
    if (!this.slots[this.selectedEnvironment]) return "Guardar perfil";
    return this.currentProfile ? "Actualizar perfil" : "Crear perfil";
  }

  isInvalid(controlName: string): boolean {
    const control = this.form.get(controlName);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  onEnvironmentChanged(): void {
    this.errorMessage = "";
    this.successMessage = "";
    if (!this.canEdit) {
      return;
    }
    this.syncCurrentEnvironmentProfile();
  }

  loadProfile(isInitial = false): void {
    if (!this.canEdit) {
      return;
    }

    this.loadConfigurationSummary(isInitial);
  }

  retryInitialLoad(): void {
    this.startInitialLoad();
  }

  get selectedEnvironment(): BillingEnvironment {
    return (this.form.controls.environment.value || "LOCAL") as BillingEnvironment;
  }

  profileStatusLabel(environmentValue: BillingEnvironment): string {
    const profile = this.profilesByEnvironment[environmentValue];
    if (!this.slots[environmentValue]) return "Sin verificar";
    if (!profile) {
      return "Faltante";
    }
    return profile.active ? "Activo" : "Inactivo";
  }

  activeSeriesCount(environmentValue: BillingEnvironment): number {
    return this.seriesRows.filter(
      (row) => row.environment === environmentValue && row.active,
    ).length;
  }

  signatureStatusLabel(environmentValue: BillingEnvironment): string {
    const profile = this.profilesByEnvironment[environmentValue];
    if (environmentValue === "PROD") {
      return profile?.certificateConfigured ? "Referenciada" : "Refs pendientes";
    }
    return profile?.certificateConfigured ? "Referenciada" : "Simulada";
  }

  providerStatusLabel(environmentValue: BillingEnvironment): string {
    const profile = this.profilesByEnvironment[environmentValue];
    if (profile?.providerConfigured) {
      return profile.secretProvider ? `Ref ${profile.secretProvider}` : "Referenciado";
    }
    if (environmentValue === "LOCAL") {
      return "Mock local";
    }
    if (environmentValue === "BETA") {
      return "Sandbox/mock";
    }
    return "Produccion bloqueada";
  }

  environmentReadinessLabel(environmentValue: BillingEnvironment): string {
    const profile = this.profilesByEnvironment[environmentValue];
    if (!profile) {
      return "Incompleto";
    }
    if (environmentValue === "PROD") {
      if (profile.certificateConfigured && profile.providerConfigured) {
        return "Refs listas; PROD bloqueado";
      }
      return "Refs pendientes";
    }
    if (this.activeSeriesCount(environmentValue) <= 0) {
      return "Incompleto";
    }
    return "Listo para pruebas";
  }

  hasActiveSeriesWithoutProfile(environmentValue: BillingEnvironment): boolean {
    return (
      this.activeSeriesCount(environmentValue) > 0 &&
      !this.profilesByEnvironment[environmentValue]
    );
  }

  digitsOnly(controlName: "ruc" | "ubigeo", maxLength: number): void {
    const control = this.form.controls[controlName];
    const sanitized = String(control.value ?? "")
      .replace(/\D+/g, "")
      .slice(0, maxLength);
    if (sanitized !== control.value) {
      control.patchValue(sanitized);
    }
  }

  private loadConfigurationSummary(isInitial = false): void {
    this.loading = true;
    this.errorMessage = "";
    if (isInitial) {
      this.initialLoadError = "";
      this.initialLoading = true;
      this.initialLoaded = false;
      this.showInitialLoader = false;
    }

    forkJoin({
      localProfile: this.profileService.get("LOCAL", this.flow.context()),
      betaProfile: this.profileService.get("BETA", this.flow.context()),
      prodProfile: this.profileService.get("PROD", this.flow.context()),
      seriesRows: this.billingSeriesService.list().pipe(catchError(() => of([]))),
    }).subscribe({
      next: ({ localProfile, betaProfile, prodProfile, seriesRows }) => {
        this.loading = false;
        if (!this.flow.current()) return;
        this.slots.LOCAL = localProfile;
        this.slots.BETA = betaProfile;
        this.slots.PROD = prodProfile;
        this.profilesByEnvironment.LOCAL = localProfile?.profile ?? null;
        this.profilesByEnvironment.BETA = betaProfile?.profile ?? null;
        this.profilesByEnvironment.PROD = prodProfile?.profile ?? null;
        this.seriesRows = seriesRows;
        this.syncCurrentEnvironmentProfile();
        if (isInitial) {
          this.finishInitialLoad();
        }
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.loading = false;
        const message = toHttpErrorMessage(
          error,
          "No se pudo cargar la configuracion tributaria por ambiente.",
        );
        if (isInitial) {
          this.initialLoadError = message;
          this.initialLoading = false;
          this.initialLoaded = false;
          this.showInitialLoader = false;
          if (this.initialLoaderTimer) {
            window.clearTimeout(this.initialLoaderTimer);
            this.initialLoaderTimer = null;
          }
          return;
        }
        this.errorMessage = message;
        this.changeDetector.markForCheck();
      },
    });
  }

  private finishInitialLoad(): void {
    this.initialLoading = false;
    this.initialLoaded = true;
    this.initialLoadError = "";
    this.showInitialLoader = false;
    if (this.initialLoaderTimer) {
      window.clearTimeout(this.initialLoaderTimer);
      this.initialLoaderTimer = null;
    }
  }

  private syncCurrentEnvironmentProfile(): void {
    if (!this.canEdit) {
      return;
    }

    const environmentValue = this.form.controls.environment.value;
    if (!environmentValue) {
      return;
    }

    const profile = this.profilesByEnvironment[environmentValue];
    if (profile) {
      this.currentProfile = profile;
      this.form.patchValue({
        ruc: profile.ruc,
        legalName: profile.legalName,
        fiscalAddress: profile.fiscalAddress,
        environment: profile.environment,
        certificateSecretRef: "",
        certificatePasswordSecretRef: "",
        providerSecretRef: "",
        certificateAlias: profile.certificateAlias || "",
        secretProvider: profile.secretProvider || "",
        active: profile.active,
      });
      this.patchExtras(profile.environment);
      return;
    }

    this.currentProfile = null;
    this.successMessage = this.slots[environmentValue] ? "No existe perfil para este ambiente. Completa el formulario para crearlo." : "";
    this.form.patchValue({
      ruc: "",
      legalName: "",
      fiscalAddress: "",
      certificateSecretRef: "",
      certificatePasswordSecretRef: "",
      providerSecretRef: "",
      certificateAlias: "",
      secretProvider: "",
      active: true,
    });
    this.patchExtras(environmentValue);
  }

  submit(): void {
    const slot = this.slots[this.selectedEnvironment];
    if (!slot || this.loading || this.review || this.flow.pending() || !this.flow.current() || !this.canEdit) {
      return;
    }

    this.errorMessage = "";
    this.successMessage = "";

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const raw = this.form.getRawValue();
    const payload: CompanyBillingProfileRequest = {
      ruc: String(raw.ruc || "").trim(),
      legalName: String(raw.legalName || "").trim(),
      fiscalAddress: String(raw.fiscalAddress || "").trim(),
      environment: (raw.environment || "LOCAL") as BillingEnvironment,
      certificateSecretRef: this.normalizeOptional(raw.certificateSecretRef),
      certificatePasswordSecretRef: this.normalizeOptional(raw.certificatePasswordSecretRef),
      providerSecretRef: this.normalizeOptional(raw.providerSecretRef),
      certificateAlias: this.normalizeOptional(raw.certificateAlias),
      secretProvider: this.normalizeCodeOptional(raw.secretProvider),
      active: !!raw.active,
    };

    const extras = {
      tradeName: this.normalizeOptional(raw.tradeName) || "",
      ubigeo: this.normalizeOptional(raw.ubigeo) || "",
      department: this.normalizeOptional(raw.department) || "",
      province: this.normalizeOptional(raw.province) || "",
      district: this.normalizeOptional(raw.district) || "",
    };

    this.flow.error.set("");
    if (!slot.profile && !payload.active) {
      this.errorMessage = "Un perfil nuevo debe crearse activo.";
      return;
    }
    this.review = { payload: Object.freeze(payload), extras, slot, references: !!(payload.certificateSecretRef ||
      payload.certificatePasswordSecretRef || payload.providerSecretRef || payload.certificateAlias || payload.secretProvider) };
  }

  async verifySave() {
    if (await this.flow.verify() && this.flow.current()) {
      this.successMessage = "Guardado confirmado. Se actualizarán los datos del servidor.";
      this.loadProfile();
    }
  }

  save(currentPassword: string): void {
    if (!this.review || !this.flow.current() || !this.canEdit || this.loading) return;
    const { payload, slot, extras } = this.review;
    if (this.slots[payload.environment] !== slot || this.selectedEnvironment !== payload.environment) return;
    const actionId = slot.profile
      ? this.flow.begin("BILLING_PROFILE_UPDATED", payload.environment + ":" + slot.profile.id)
      : this.flow.begin("BILLING_PROFILE_CREATED", payload.environment);
    if (!actionId) return;
    this.loading = true;
    this.profileService.save(payload,slot,{actionId,currentPassword},this.flow.context()).subscribe({
      next: saved => {
        if (!this.flow.current() || !saved.profile) return;
        this.flow.finish();
        this.review = null;
        this.loading = false;
        this.slots[payload.environment] = saved;
        this.currentProfile = saved.profile;
        this.profilesByEnvironment[payload.environment] = saved.profile;
        this.successMessage = "Perfil tributario guardado correctamente.";
        try { this.persistExtras(payload.environment,extras); }
        catch { this.errorMessage = "El perfil se guardó. No se pudieron conservar los datos locales."; }
        this.form.patchValue({ certificateSecretRef: "", certificatePasswordSecretRef: "", providerSecretRef: "",
          certificateAlias: saved.profile.certificateAlias || "", secretProvider: saved.profile.secretProvider || "" });
        if (!saved.profile.active) this.loadProfile();
        this.changeDetector.markForCheck();
      },
      error: error => {
        if (!this.flow.current()) return;
        this.loading = false;
        this.flow.failed(error);
        if (error.status !== 429 && error.error?.code !== "SENSITIVE_VERIFICATION_FAILED") {
          this.review = null;
          if (error.status === 412) this.slots[payload.environment] = null;
          this.errorMessage = error.status === 412 ? "El perfil cambió. Recarga y revisa los datos antes de continuar."
            : error.status === 409 || error.status === 422 ? toHttpErrorMessage(error,this.flow.error()) : this.flow.error();
        }
        this.changeDetector.markForCheck();
      },
    });
  }

  private patchExtras(environmentValue: BillingEnvironment): void {
    const extras = this.readExtras(environmentValue);
    this.form.patchValue({
      tradeName: extras.tradeName,
      ubigeo: extras.ubigeo,
      department: extras.department,
      province: extras.province,
      district: extras.district,
    });
  }

  private persistExtras(
    environmentValue: BillingEnvironment,
    extras: BillingProfileExtras,
  ): void {
    localStorage.setItem(
      this.extrasStorageKey(environmentValue),
      JSON.stringify(extras),
    );
  }

  private readExtras(
    environmentValue: BillingEnvironment,
  ): BillingProfileExtras {
    try {
      const raw = localStorage.getItem(this.extrasStorageKey(environmentValue));
      if (!raw) {
        return this.emptyExtras();
      }

      const parsed = JSON.parse(raw) as Partial<BillingProfileExtras>;
      return {
        tradeName: typeof parsed.tradeName === "string" ? parsed.tradeName : "",
        ubigeo: typeof parsed.ubigeo === "string" ? parsed.ubigeo : "",
        department:
          typeof parsed.department === "string" ? parsed.department : "",
        province: typeof parsed.province === "string" ? parsed.province : "",
        district: typeof parsed.district === "string" ? parsed.district : "",
      };
    } catch {
      return this.emptyExtras();
    }
  }

  private emptyExtras(): BillingProfileExtras {
    return {
      tradeName: "",
      ubigeo: "",
      department: "",
      province: "",
      district: "",
    };
  }

  private extrasStorageKey(environmentValue: BillingEnvironment): string {
    return `billing_profile_extras_${environmentValue}`;
  }

  private normalizeOptional(value: unknown): string | null {
    const text = String(value ?? "").trim();
    return text ? text : null;
  }

  private normalizeCodeOptional(value: unknown): string | null {
    return this.normalizeOptional(value)?.toUpperCase() || null;
  }
}

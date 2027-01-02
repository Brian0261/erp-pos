import { CommonModule } from "@angular/common";
import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { Subscription } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import { createBoundAuthContext } from "../../core/auth/bound-auth-context";
import { PosDialogFocusDirective } from "./components/pos-dialog-focus.directive";
import {
  ADMINISTRATIVE_CLOSE_REASON_MAX,
  ADMINISTRATIVE_CLOSE_REASON_MIN,
  AdministrativeCloseOutcome,
  CashStatusRead,
  classifyAdministrativeCloseFailure,
  classifyAdministrativeCloseSuccess,
  interpretCashStatusRead,
} from "./data/cash-close-outcome";
import { CashRegisterService } from "./data/cash-register.service";
import { documentStatusLabel, operationReference } from "./data/operation-outcome";
import {
  CashOperationState,
  CashRegisterResponse,
  CashRegisterStatus,
  CashSupervisionOperation,
  CashSupervisionPage,
  CashSupervisionSession,
} from "./data/sales.models";

const PAGE_SIZE = 10;

/**
 * Phases of the administrative close dialog (W1). The only path that dispatches the write is `submitClose()` from the
 * `editing` phase; nothing else (not an error, not a timeout, not a session change, not a status read) re-executes it.
 */
type ClosePhase =
  | "editing" | "submitting" | "confirmed" | "uncertain" | "rejected" | "already-closed" | "contention"
  | "authorization" | "session" | "checking" | "status";

interface CloseDialog {
  readonly target: CashSupervisionSession;
  readonly phase: ClosePhase;
  readonly message: string;
  readonly result: CashRegisterResponse | null;
  readonly status: CashStatusRead | null;
}

/**
 * COMM-RECOVERY-2 supervision of cash sessions inside `/caja`: R0 list, R1 operations of one selected cash (read only) and
 * the exceptional administrative close W1. It is visible only to ADMIN/SUPERVISOR without CAJERO; W1 only to ADMIN without
 * CAJERO. The backend authorizes every call: this component never is the authority. It loads nothing until the user opens it.
 */
@Component({
  selector: "app-cash-supervision",
  imports: [CommonModule, ReactiveFormsModule, PosDialogFocusDirective],
  template: `
    @if (visible()) {
      <details class="panel supervision-panel" (toggle)="onToggle($event)">
        <summary class="supervision-summary">
          <span>Supervisión de cajas</span>
          <span class="supervision-summary__note">Todas las cajas · solo lectura</span>
        </summary>

        @if (opened()) {
          <div class="supervision-body">
            @if (retired()) {
              <p class="ui-alert ui-alert--error" role="alert">
                La sesión cambió o no pudo verificarse. Vuelve a abrir esta vista y consulta el estado de la caja antes de repetir cualquier cierre.
              </p>
            } @else {
              <p class="supervision-note">
                Los importes de una caja abierta son informativos: el efectivo esperado definitivo se calcula al cerrarla.
                @if (canClose()) {
                  El cierre administrativo es excepcional y solo corresponde cuando el cajero no puede cerrar su caja.
                }
              </p>

              <div class="supervision-toolbar">
                <div class="segment-group" role="group" aria-label="Estado de las cajas">
                  <button type="button" class="segment" [class.is-active]="tab() === 'OPEN'" [attr.aria-pressed]="tab() === 'OPEN'" (click)="selectTab('OPEN')">Abiertas</button>
                  <button type="button" class="segment" [class.is-active]="tab() === 'CLOSED'" [attr.aria-pressed]="tab() === 'CLOSED'" (click)="selectTab('CLOSED')">Cerradas</button>
                </div>
                <button type="button" class="ui-button ui-button--secondary" (click)="reloadSessions()" [disabled]="listLoading()">
                  {{ listLoading() ? "Actualizando..." : "Actualizar" }}
                </button>
              </div>

              <div role="status" aria-live="polite">
                @if (listLoading() && !sessions()) { <p class="ui-alert ui-alert--info">Cargando cajas...</p> }
              </div>
              @if (listError()) { <p class="ui-alert ui-alert--error" role="alert">{{ listError() }}</p> }

              @if (sessions(); as page) {
                @if (page.items.length === 0) {
                  <p class="ui-empty-state">{{ tab() === 'OPEN' ? 'No hay cajas abiertas.' : 'No hay cajas cerradas.' }}</p>
                } @else {
                  <div class="table-scroll">
                    <table class="supervision-table">
                      <caption class="visually-hidden">{{ tab() === 'OPEN' ? 'Cajas abiertas' : 'Cajas cerradas' }}, de la más reciente a la más antigua</caption>
                      <thead>
                        <tr>
                          <th scope="col">Caja</th>
                          <th scope="col">Cajero</th>
                          <th scope="col">Apertura</th>
                          <th scope="col">Saldo inicial</th>
                          @if (tab() === 'OPEN') {
                            <th scope="col">Esperado (informativo)</th>
                            <th scope="col">Preparaciones pendientes</th>
                          } @else {
                            <th scope="col">Cierre</th>
                            <th scope="col">Esperado</th>
                            <th scope="col">Contado</th>
                            <th scope="col">Diferencia</th>
                          }
                          <th scope="col">Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (row of page.items; track row.id) {
                          <tr [class.is-selected]="selected()?.id === row.id">
                            <th scope="row">#{{ row.id }}</th>
                            <td>{{ row.openedByUsername || 'Sin nombre' }}</td>
                            <td>{{ formatDateTime(row.openedAt) }}</td>
                            <td>{{ formatMoney(row.openingAmount) }}</td>
                            @if (tab() === 'OPEN') {
                              <td>{{ moneyOrDash(row.expectedCashEstimate) }}</td>
                              <td>{{ row.preparedOperations }}</td>
                            } @else {
                              <td>{{ closeLabel(row) }}</td>
                              <td>{{ moneyOrDash(row.expectedCashAmount) }}</td>
                              <td>{{ moneyOrDash(row.countedAmount) }}</td>
                              <td>{{ moneyOrDash(row.differenceAmount) }}</td>
                            }
                            <td class="row-actions">
                              <button type="button" class="ui-button ui-button--secondary" (click)="selectSession(row)">Operaciones</button>
                              @if (canCloseAdministratively(row)) {
                                <button type="button" class="ui-button ui-button--danger" (click)="openCloseDialog(row)">Cierre administrativo</button>
                              }
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                  <nav class="pager" aria-label="Paginación de cajas">
                    <button type="button" class="ui-button ui-button--secondary" (click)="goToSessionsPage(page.page - 1)" [disabled]="listLoading() || page.page <= 0">Anterior</button>
                    <span>Página {{ page.page + 1 }} de {{ Math.max(page.totalPages, 1) }} · {{ page.totalItems }} cajas</span>
                    <button type="button" class="ui-button ui-button--secondary" (click)="goToSessionsPage(page.page + 1)" [disabled]="listLoading() || page.page + 1 >= page.totalPages">Siguiente</button>
                  </nav>
                }
              }

              @if (selected(); as current) {
                <section class="operations-panel" aria-labelledby="supervision-operations-title">
                  <header class="operations-head">
                    <div>
                      <h3 id="supervision-operations-title">Operaciones de la caja #{{ current.id }}</h3>
                      <p class="supervision-note">
                        {{ current.status === 'OPEN' ? 'Caja abierta: las operaciones pueden cambiar mientras se atiende.' : 'Caja cerrada: las preparaciones pendientes ya no son ejecutables.' }}
                        Solo se muestra información de presentación, sin datos del cliente.
                      </p>
                    </div>
                    <div class="operations-controls">
                      <label class="inline-field">
                        <span>Estado</span>
                        <select [value]="opsState() ?? ''" (change)="selectOperationsState($any($event.target).value)">
                          <option value="">Todas</option>
                          <option value="PREPARED">Preparadas</option>
                          <option value="COMPLETED">Completadas</option>
                          <option value="CANCELLED">Canceladas</option>
                        </select>
                      </label>
                      <button type="button" class="ui-button ui-button--secondary" (click)="reloadOperations()" [disabled]="opsLoading()">Actualizar</button>
                      <button type="button" class="ui-button ui-button--secondary" (click)="clearSelection()">Cerrar detalle</button>
                    </div>
                  </header>

                  <div role="status" aria-live="polite">
                    @if (opsLoading() && !operations()) { <p class="ui-alert ui-alert--info">Cargando operaciones...</p> }
                  </div>
                  @if (opsError()) { <p class="ui-alert ui-alert--error" role="alert">{{ opsError() }}</p> }

                  @if (operations(); as ops) {
                    @if (ops.items.length === 0) {
                      <p class="ui-empty-state">No hay operaciones para este filtro.</p>
                    } @else {
                      <div class="table-scroll">
                        <table class="supervision-table">
                          <caption class="visually-hidden">Operaciones de la caja #{{ current.id }}</caption>
                          <thead>
                            <tr>
                              <th scope="col">Referencia</th>
                              <th scope="col">Origen</th>
                              <th scope="col">Estado</th>
                              <th scope="col">Venta</th>
                              <th scope="col">Comprobante</th>
                              <th scope="col">Total preparado</th>
                              <th scope="col">Creada</th>
                            </tr>
                          </thead>
                          <tbody>
                            @for (op of ops.items; track op.operationId) {
                              <tr>
                                <th scope="row"><code>{{ reference(op.operationId) }}</code></th>
                                <td>{{ originLabel(op.origin) }}</td>
                                <td><span class="state-chip" [ngClass]="'state-chip--' + operationTone(op, current)">{{ operationStateLabel(op, current) }}</span></td>
                                <td>{{ op.saleNumber || '—' }}</td>
                                <td>{{ receiptLabel(op) }}</td>
                                <td>{{ op.state === 'PREPARED' ? moneyOrDash(op.preparedTotal) : '—' }}</td>
                                <td>{{ formatDateTime(op.createdAt) }}</td>
                              </tr>
                            }
                          </tbody>
                        </table>
                      </div>
                      <nav class="pager" aria-label="Paginación de operaciones">
                        <button type="button" class="ui-button ui-button--secondary" (click)="goToOperationsPage(ops.page - 1)" [disabled]="opsLoading() || ops.page <= 0">Anterior</button>
                        <span>Página {{ ops.page + 1 }} de {{ Math.max(ops.totalPages, 1) }} · {{ ops.totalItems }} operaciones</span>
                        <button type="button" class="ui-button ui-button--secondary" (click)="goToOperationsPage(ops.page + 1)" [disabled]="opsLoading() || ops.page + 1 >= ops.totalPages">Siguiente</button>
                      </nav>
                    }
                  }
                </section>
              }
            }
          </div>
        }
      </details>

      @if (dialog(); as d) {
        <div class="w1-backdrop">
          <section class="w1-dialog" role="dialog" aria-modal="true" aria-labelledby="w1-title" tabindex="-1" appPosDialogFocus (posDialogClose)="requestClose()">
            <header>
              <h2 id="w1-title">Cierre administrativo · Caja #{{ d.target.id }}</h2>
              <p class="supervision-note">Cajero: {{ d.target.openedByUsername || 'Sin nombre' }} · Abierta el {{ formatDateTime(d.target.openedAt) }}</p>
            </header>

            @switch (d.phase) {
              @case ('editing') {
                <div class="w1-warning" role="note">
                  <strong>Uso excepcional.</strong> Antes de continuar: detén la atención en esa caja, espera a que terminen las operaciones en curso y cuenta físicamente el efectivo.
                </div>
                <dl class="w1-facts">
                  <div><dt>Preparaciones pendientes (informativo)</dt><dd>{{ d.target.preparedOperations }}</dd></div>
                  <div><dt>Efectivo esperado estimado (informativo)</dt><dd>{{ moneyOrDash(d.target.expectedCashEstimate) }}</dd></div>
                </dl>
                <p class="supervision-note">
                  Al cerrar la caja, las preparaciones pendientes dejan de ser ejecutables: el cajero debe cancelarlas y registrar la venta de nuevo en una caja abierta.
                  Estas cifras pueden haber cambiado; el sistema recalcula el efectivo esperado al cerrar y la diferencia se registra, no se oculta.
                </p>
                @if (d.message) { <p class="ui-alert ui-alert--error" role="alert">{{ d.message }}</p> }
                <form class="w1-form" [formGroup]="closeForm" (ngSubmit)="submitClose()">
                  <label class="field">
                    <span>Efectivo contado (arqueo físico) *</span>
                    <input type="number" formControlName="countedAmount" min="0" step="0.01" inputmode="decimal" />
                  </label>
                  <label class="field">
                    <span>Motivo del cierre administrativo * (mínimo {{ reasonMin }} caracteres)</span>
                    <textarea formControlName="reason" [attr.maxlength]="reasonMax"></textarea>
                    <small>{{ reasonLength() }} / {{ reasonMax }}</small>
                  </label>
                  <label class="check">
                    <input type="checkbox" formControlName="acknowledged" />
                    <span>Confirmo que el efectivo fue contado físicamente y que este cierre no se puede deshacer.</span>
                  </label>
                  <div class="w1-actions">
                    <button type="button" class="ui-button ui-button--secondary" (click)="requestClose()">Cancelar</button>
                    <button type="submit" class="ui-button ui-button--danger" [disabled]="!closeFormValid()">Cerrar caja de otro usuario</button>
                  </div>
                </form>
              }
              @case ('submitting') {
                <div role="status" aria-live="polite">
                  <p class="ui-alert ui-alert--info"><strong>Cierre en curso.</strong> No repitas la acción ni cierres esta ventana: espera la respuesta.</p>
                </div>
              }
              @case ('confirmed') {
                <div role="status" aria-live="polite">
                  <p class="ui-alert ui-alert--success"><strong>Cierre confirmado.</strong> La caja #{{ d.target.id }} fue cerrada administrativamente.</p>
                </div>
                @if (d.result; as result) {
                  <dl class="w1-facts">
                    <div><dt>Efectivo esperado</dt><dd>{{ moneyOrDash(result.expectedCashAmount) }}</dd></div>
                    <div><dt>Efectivo contado</dt><dd>{{ moneyOrDash(result.countedAmount) }}</dd></div>
                    <div><dt>Diferencia</dt><dd>{{ moneyOrDash(result.differenceAmount) }}</dd></div>
                  </dl>
                }
                <p class="supervision-note">Si la diferencia no es esperada, recuenta y documenta el caso; la diferencia no se corrige desde esta pantalla.</p>
                <div class="w1-actions"><button type="button" class="ui-button ui-button--primary" (click)="finishDialog()">Cerrar ventana</button></div>
              }
              @case ('checking') {
                <div role="status" aria-live="polite"><p class="ui-alert ui-alert--info">Consultando el estado de la caja...</p></div>
              }
              @default {
                <div role="alert">
                  <p class="ui-alert" [ngClass]="d.phase === 'uncertain' || d.phase === 'session' ? 'ui-alert--error' : 'ui-alert--info'">
                    <strong>{{ phaseTitle(d.phase) }}</strong> {{ d.message }}
                  </p>
                </div>
                @if (d.phase === 'status' && d.status; as status) {
                  <p class="supervision-note">{{ statusMessage(status) }}</p>
                }
                <div class="w1-actions">
                  @if (d.phase !== 'status' || d.status?.kind === 'INVALID') {
                    <button type="button" class="ui-button ui-button--secondary" (click)="checkStatus()">Consultar estado</button>
                  }
                  @if (d.phase === 'rejected') {
                    <button type="button" class="ui-button ui-button--secondary" (click)="backToEditing()">Corregir datos</button>
                  }
                  @if (d.phase === 'status' && d.status?.kind === 'OPEN') {
                    <button type="button" class="ui-button ui-button--secondary" (click)="backToEditing()">Volver al formulario</button>
                  }
                  <button type="button" class="ui-button ui-button--primary" (click)="finishDialog()">Cerrar ventana</button>
                </div>
              }
            }
          </section>
        </div>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`
    :host { display: block; }
    .panel { border: 1px solid var(--color-border-default); border-radius: var(--radius-md); padding: var(--space-3); background: var(--color-bg-surface); }
    .supervision-summary { display: flex; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; cursor: pointer; font-weight: 700; }
    .supervision-summary__note { color: var(--color-text-secondary); font-size: var(--font-size-sm); font-weight: 400; }
    .supervision-body { display: grid; gap: var(--space-3); margin-top: var(--space-3); }
    .supervision-note { margin: 0; color: var(--color-text-secondary); font-size: var(--font-size-sm); }
    .supervision-toolbar, .operations-head, .operations-controls, .pager, .row-actions, .w1-actions { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
    .supervision-toolbar, .operations-head { justify-content: space-between; }
    .pager { justify-content: center; }
    .segment-group { display: inline-flex; border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); overflow: hidden; }
    .segment { border: 0; background: var(--color-bg-surface); padding: 0.45rem 0.9rem; cursor: pointer; font: inherit; color: inherit; }
    .segment.is-active { background: var(--color-border-strong); font-weight: 700; }
    .table-scroll { overflow-x: auto; }
    .supervision-table { width: 100%; border-collapse: collapse; font-size: var(--font-size-sm); }
    .supervision-table th, .supervision-table td { text-align: left; padding: 0.5rem 0.6rem; border-bottom: 1px solid var(--color-border-default); vertical-align: middle; }
    .supervision-table thead th { color: var(--color-text-secondary); white-space: nowrap; }
    .supervision-table tr.is-selected { background: rgba(56, 189, 248, 0.08); }
    .operations-panel { display: grid; gap: var(--space-2); border-top: 1px solid var(--color-border-default); padding-top: var(--space-3); }
    .operations-panel h3 { margin: 0; }
    .inline-field { display: inline-flex; gap: var(--space-1); align-items: center; font-size: var(--font-size-sm); }
    .inline-field select { padding: 0.4rem 0.5rem; border-radius: var(--radius-sm); border: 1px solid var(--color-border-strong); background: var(--color-bg-surface); color: inherit; }
    .state-chip { display: inline-block; padding: 0.1rem 0.55rem; border-radius: 999px; border: 1px solid transparent; font-size: var(--font-size-sm); font-weight: 700; white-space: nowrap; }
    .state-chip--ok { background: rgba(34, 197, 94, 0.16); color: #14532d; border-color: rgba(34, 197, 94, 0.3); }
    .state-chip--pending { background: rgba(245, 158, 11, 0.16); color: #8a5a00; border-color: rgba(245, 158, 11, 0.3); }
    .state-chip--blocked { background: rgba(239, 68, 68, 0.14); color: #991b1b; border-color: rgba(239, 68, 68, 0.3); }
    .state-chip--neutral { background: rgba(107, 114, 128, 0.14); color: #374151; border-color: rgba(107, 114, 128, 0.28); }
    .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .w1-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: var(--space-3); background: rgba(15, 23, 42, 0.55); }
    .w1-dialog { width: min(100%, 38rem); max-height: 92vh; max-height: 92dvh; overflow-y: auto; display: grid; gap: var(--space-3); padding: var(--space-4); border: 1px solid var(--color-border-default); border-radius: var(--radius-lg); background: var(--color-bg-surface); box-shadow: 0 20px 60px rgba(15, 23, 42, 0.3); }
    .w1-dialog h2 { margin: 0; }
    .w1-warning { padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); border: 1px solid rgba(245, 158, 11, 0.4); background: rgba(245, 158, 11, 0.12); }
    .w1-facts { display: grid; gap: var(--space-2); margin: 0; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); }
    .w1-facts div { display: grid; gap: 0.15rem; }
    .w1-facts dt { color: var(--color-text-secondary); font-size: var(--font-size-sm); }
    .w1-facts dd { margin: 0; font-weight: 700; }
    .w1-form { display: grid; gap: var(--space-3); }
    .field { display: grid; gap: var(--space-1); }
    .field span { font-size: var(--font-size-sm); color: var(--color-text-secondary); font-weight: 700; }
    .field small { color: var(--color-text-secondary); text-align: right; }
    .field input, .field textarea { padding: 0.6rem 0.7rem; border-radius: var(--radius-sm); border: 1px solid var(--color-border-strong); background: var(--color-bg-surface); color: inherit; font: inherit; }
    .field textarea { min-height: 88px; resize: vertical; }
    .check { display: flex; gap: var(--space-2); align-items: flex-start; }
    .w1-actions { justify-content: flex-end; }
    @media (max-width: 640px) { .w1-backdrop { align-items: end; padding: var(--space-2); } .w1-dialog { width: 100%; } }
  `],
})
export class CashSupervisionComponent {
  protected readonly Math = Math;
  readonly reasonMin = ADMINISTRATIVE_CLOSE_REASON_MIN;
  readonly reasonMax = ADMINISTRATIVE_CLOSE_REASON_MAX;

  private readonly auth = inject(AuthService);
  private readonly cash = inject(CashRegisterService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly formBuilder = inject(FormBuilder);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  private readonly roles = computed(() => this.auth.verifiedProfile()?.roles ?? null);
  /** ADMIN or SUPERVISOR without CAJERO: transversal read. */
  readonly visible = computed(() => {
    const roles = this.roles();
    return !!roles && !roles.includes("CAJERO") && (roles.includes("ADMIN") || roles.includes("SUPERVISOR"));
  });
  /** ADMIN without CAJERO: W1. A SUPERVISOR never closes another user's cash. */
  readonly canClose = computed(() => this.visible() && !!this.roles()?.includes("ADMIN"));

  readonly opened = signal(false);
  readonly retired = signal(false);
  readonly tab = signal<CashRegisterStatus>("OPEN");
  readonly sessions = signal<CashSupervisionPage<CashSupervisionSession> | null>(null);
  readonly listLoading = signal(false);
  readonly listError = signal("");
  readonly selected = signal<CashSupervisionSession | null>(null);
  readonly operations = signal<CashSupervisionPage<CashSupervisionOperation> | null>(null);
  readonly opsLoading = signal(false);
  readonly opsError = signal("");
  readonly opsState = signal<CashOperationState | null>(null);
  readonly dialog = signal<CloseDialog | null>(null);

  readonly closeForm = this.formBuilder.nonNullable.group({
    countedAmount: this.formBuilder.nonNullable.control<number | null>(null),
    reason: "",
    acknowledged: false,
  });
  private readonly formRevision = signal(0);
  readonly reasonLength = computed(() => { this.formRevision(); return this.closeForm.controls.reason.value.length; });
  readonly closeFormValid = computed(() => { this.formRevision(); return this.validateClose() === null; });

  private bound: { readonly sessionId: string; readonly actorId: string } | null = null;
  private listSub: Subscription | null = null;
  private opsSub: Subscription | null = null;
  private statusSub: Subscription | null = null;
  private listSeq = 0;
  private opsSeq = 0;
  private statusSeq = 0;
  private closeIntent: symbol | null = null;
  private page = 0;
  private opsPage = 0;

  constructor() {
    const form = this.closeForm.valueChanges.subscribe(() => this.formRevision.update(v => v + 1));
    const changes = this.auth.credentialChanges$.subscribe(() => this.verifyContext());
    this.destroyRef.onDestroy(() => {
      form.unsubscribe();
      changes.unsubscribe();
      // The in-flight administrative close, if any, is deliberately not cancelled here: its answer is simply not published.
      this.cancelReads();
    });
    effect(() => {
      const allowed = this.visible();
      const profile = this.auth.verifiedProfile();
      untracked(() => {
        if (!this.bound) return;
        if (!allowed || !profile) this.retire();
        else this.verifyContext();
      });
    });
  }

  // ---- context --------------------------------------------------------------------------------------------------

  private bind(): boolean {
    if (this.bound) return this.verifyContext();
    const sessionId = this.auth.getSessionId(), actorId = this.auth.getVerifiedActorId();
    if (!sessionId || !actorId) return false;
    this.bound = Object.freeze({ sessionId, actorId });
    return true;
  }

  private verifyContext(): boolean {
    const bound = this.bound;
    if (!bound) return false;
    if (this.auth.getSessionId() === bound.sessionId && this.auth.getVerifiedActorId() === bound.actorId && this.visible()) return true;
    this.retire();
    return false;
  }

  private context() {
    const bound = this.bound;
    if (!bound || !this.verifyContext()) return null;
    try { return createBoundAuthContext(bound.sessionId); } catch { this.retire(); return null; }
  }

  /** Drops every datum and any pending read: nothing of another session or actor is ever published here. */
  private retire(): void {
    if (this.retired()) return;
    this.cancelReads();
    this.closeIntent = null;
    this.retired.set(true);
    this.sessions.set(null);
    this.operations.set(null);
    this.selected.set(null);
    this.show(null);
  }

  private show(next: CloseDialog | null): void {
    this.dialog.set(next);
    if (!next) return;
    // The control that had focus may disappear with the phase change: keep keyboard and screen-reader focus inside the dialog.
    afterNextRender(() => {
      const dialog = this.host.nativeElement.querySelector<HTMLElement>(".w1-dialog");
      if (dialog && !dialog.contains(document.activeElement)) {
        (dialog.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)") ?? dialog).focus();
      }
    }, { injector: this.injector });
  }

  private cancelReads(): void {
    this.listSeq++; this.opsSeq++; this.statusSeq++;
    this.listSub?.unsubscribe(); this.opsSub?.unsubscribe(); this.statusSub?.unsubscribe();
    this.listSub = this.opsSub = this.statusSub = null;
  }

  // ---- R0 -------------------------------------------------------------------------------------------------------

  onToggle(event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    this.opened.set(open);
    if (open && !this.retired()) {
      if (!this.bind()) { this.listError.set("No se pudo verificar la sesión. Vuelve a abrir esta vista."); return; }
      this.loadSessions();
    }
  }

  selectTab(tab: CashRegisterStatus): void {
    if (this.tab() === tab) return;
    this.tab.set(tab);
    this.page = 0;
    this.sessions.set(null);
    this.clearSelection();
    this.loadSessions();
  }

  reloadSessions(): void { this.loadSessions(); }

  goToSessionsPage(page: number): void {
    if (page < 0) return;
    this.page = page;
    this.loadSessions();
  }

  private loadSessions(): void {
    const context = this.context();
    if (!context) return;
    this.listSub?.unsubscribe();
    const seq = ++this.listSeq;
    this.listLoading.set(true);
    this.listError.set("");
    this.listSub = this.cash.listSessions({ status: this.tab(), page: this.page, size: PAGE_SIZE }, context).subscribe({
      next: page => {
        if (!this.live(seq, this.listSeq)) return;
        this.listLoading.set(false);
        this.sessions.set(page);
      },
      error: () => {
        if (!this.live(seq, this.listSeq)) return;
        this.listLoading.set(false);
        this.listError.set("No se pudieron consultar las cajas. Vuelve a intentarlo.");
      },
    });
  }

  private live(seq: number, current: number): boolean {
    return !this.destroyRef.destroyed && !this.retired() && seq === current && this.verifyContext();
  }

  // ---- R1 -------------------------------------------------------------------------------------------------------

  selectSession(session: CashSupervisionSession): void {
    this.selected.set(session);
    this.opsState.set(null);
    this.opsPage = 0;
    this.operations.set(null);
    this.loadOperations();
  }

  clearSelection(): void {
    this.opsSeq++;
    this.opsSub?.unsubscribe(); this.opsSub = null;
    this.selected.set(null);
    this.operations.set(null);
    this.opsLoading.set(false);
    this.opsError.set("");
  }

  selectOperationsState(value: string): void {
    this.opsState.set(value === "PREPARED" || value === "COMPLETED" || value === "CANCELLED" ? value : null);
    this.opsPage = 0;
    this.loadOperations();
  }

  reloadOperations(): void { this.loadOperations(); }

  goToOperationsPage(page: number): void {
    if (page < 0) return;
    this.opsPage = page;
    this.loadOperations();
  }

  private loadOperations(): void {
    const target = this.selected();
    const context = this.context();
    if (!target || !context) return;
    this.opsSub?.unsubscribe();
    const seq = ++this.opsSeq;
    this.opsLoading.set(true);
    this.opsError.set("");
    this.opsSub = this.cash.listOperations(target.id, { state: this.opsState(), page: this.opsPage, size: PAGE_SIZE }, context).subscribe({
      next: page => {
        if (!this.live(seq, this.opsSeq) || this.selected()?.id !== target.id) return;
        this.opsLoading.set(false);
        this.operations.set(page);
      },
      error: () => {
        if (!this.live(seq, this.opsSeq)) return;
        this.opsLoading.set(false);
        this.opsError.set("No se pudieron consultar las operaciones de esta caja. Vuelve a intentarlo.");
      },
    });
  }

  // ---- W1 -------------------------------------------------------------------------------------------------------

  canCloseAdministratively(row: CashSupervisionSession): boolean {
    return this.canClose() && row.status === "OPEN" && !!this.bound && row.openedByUserId !== this.bound.actorId;
  }

  openCloseDialog(target: CashSupervisionSession): void {
    if (this.dialog() || !this.canCloseAdministratively(target) || !this.verifyContext()) return;
    this.closeForm.reset({ countedAmount: null, reason: "", acknowledged: false });
    this.show({ target, phase: "editing", message: "", result: null, status: null });
  }

  private validateClose(): string | null {
    const value = this.closeForm.getRawValue();
    const counted = value.countedAmount;
    if (counted === null || typeof counted !== "number" || !Number.isFinite(counted) || counted < 0
        || Math.abs(counted * 100 - Math.round(counted * 100)) > 1e-6) {
      return "El efectivo contado debe ser un monto mayor o igual a 0 con máximo 2 decimales.";
    }
    const reason = value.reason.trim();
    if (reason.length < this.reasonMin || reason.length > this.reasonMax) {
      return `El motivo debe tener entre ${this.reasonMin} y ${this.reasonMax} caracteres.`;
    }
    return value.acknowledged ? null : "Confirma que el efectivo fue contado físicamente.";
  }

  /** The single dispatch point of the administrative close. It is only reachable from the `editing` phase by the user. */
  submitClose(): void {
    const d = this.dialog();
    if (!d || d.phase !== "editing" || this.closeIntent !== null || this.destroyRef.destroyed) return;
    const invalid = this.validateClose();
    if (invalid) { this.show({ ...d, message: invalid }); return; }
    const context = this.context();
    const bound = this.bound;
    if (!context || !bound || !this.canCloseAdministratively(d.target)) return;
    const value = this.closeForm.getRawValue();
    const payload = Object.freeze({ countedAmount: value.countedAmount as number, reason: value.reason.trim() });
    const intent = Symbol();
    this.closeIntent = intent;
    this.show({ ...d, phase: "submitting", message: "" });
    this.cash.administrativeClose(d.target.id, payload, context).subscribe({
      next: body => this.finishClose(intent, d.target, classifyAdministrativeCloseSuccess(body, d.target.id)),
      error: (error: unknown) => this.finishClose(intent, d.target, classifyAdministrativeCloseFailure(error)),
      complete: () => this.finishClose(intent, d.target, { kind: "UNCERTAIN" }),
    });
  }

  private finishClose(intent: symbol, target: CashSupervisionSession, outcome: AdministrativeCloseOutcome): void {
    // A second terminal event of the same attempt (complete after next/error) finds the intent already released.
    if (this.closeIntent !== intent || this.destroyRef.destroyed) return;
    this.closeIntent = null;
    if (!this.verifyContext()) return;
    const base = { target, result: null, status: null } as const;
    switch (outcome.kind) {
      case "CONFIRMED":
        this.show({ ...base, phase: "confirmed", message: "", result: outcome.session });
        this.markClosed(target.id);
        this.refreshAfterClose();
        return;
      case "REJECTED":
        this.show({ ...base, phase: "rejected", message: outcome.code === "OWNER_CLOSE_REQUIRED"
          ? "No puedes usar el cierre administrativo en tu propia caja. Usa el cierre normal."
          : outcome.code === "NOT_FOUND" ? "La caja no está disponible."
          : "El servidor rechazó los datos del cierre. Revisa el efectivo contado y el motivo." });
        return;
      case "ALREADY_CLOSED":
        this.show({ ...base, phase: "already-closed", message: "La caja ya estaba cerrada cuando llegó la solicitud. No se puede afirmar qué solicitud la cerró; consulta el estado." });
        this.markClosed(target.id);
        this.refreshAfterClose();
        return;
      case "CONTENTION":
        this.show({ ...base, phase: "contention", message: "La caja está ocupada con otra operación y no se pudo completar el cierre ahora. Consulta el estado antes de decidir; no lo repitas automáticamente." });
        return;
      case "AUTHORIZATION":
        this.show({ ...base, phase: "authorization", message: "No tienes autorización para cerrar esta caja administrativamente. Consulta el estado de la caja." });
        return;
      case "SESSION":
        this.show({ ...base, phase: "session", message: "La sesión no pudo verificarse. No se puede confirmar el cierre; no lo repitas y consulta el estado." });
        return;
      case "UNCERTAIN":
        this.show({ ...base, phase: "uncertain", message: "No se pudo confirmar el cierre. No lo repitas; consulta el estado." });
        return;
    }
  }

  /** Read only. A status read never executes, schedules or enables an automatic close. */
  checkStatus(): void {
    const d = this.dialog();
    if (!d || d.phase === "submitting" || d.phase === "checking" || d.phase === "confirmed" || d.phase === "editing") return;
    const context = this.context();
    const bound = this.bound;
    if (!context || !bound) return;
    this.statusSub?.unsubscribe();
    const seq = ++this.statusSeq;
    this.show({ ...d, phase: "checking", message: "" });
    const target = d.target;
    const fail = (): void => {
      if (this.destroyRef.destroyed || !this.verifyContext()) return;
      this.show({ target, result: null, phase: "status", status: { kind: "INVALID" },
        message: "No se pudo consultar el estado. No repitas el cierre; vuelve a consultar." });
    };
    this.statusSub = this.cash.getById(target.id, context).subscribe({
      next: body => {
        if (this.destroyRef.destroyed || !this.verifyContext() || seq !== this.statusSeq) return;
        const status = interpretCashStatusRead(body, target.id, bound.actorId);
        if (status.kind === "INVALID") { fail(); return; }
        this.show({ target, result: null, phase: "status", status, message: "" });
        if (status.kind !== "OPEN") this.markClosed(target.id);
        this.refreshAfterClose();
      },
      error: () => { if (seq === this.statusSeq) fail(); },
    });
  }

  backToEditing(): void {
    const d = this.dialog();
    if (!d || this.closeIntent !== null || (d.phase !== "rejected" && !(d.phase === "status" && d.status?.kind === "OPEN"))) return;
    this.closeForm.patchValue({ acknowledged: false });
    this.show({ ...d, phase: "editing", message: "", status: null });
  }

  /** Escape / Cancel: never while the close or a status read is in flight. */
  requestClose(): void {
    const d = this.dialog();
    if (!d || d.phase === "submitting" || d.phase === "checking") return;
    this.finishDialog();
  }

  finishDialog(): void {
    const d = this.dialog();
    if (!d || d.phase === "submitting" || d.phase === "checking") return;
    const refresh = d.phase !== "editing";
    this.show(null);
    this.closeForm.reset({ countedAmount: null, reason: "", acknowledged: false });
    if (refresh) this.refreshAfterClose();
  }

  /** The selected row is a snapshot: once the cash is known to be CLOSED its detail must stop describing it as open. */
  private markClosed(cashId: number): void {
    this.selected.update(current => current && current.id === cashId && current.status !== "CLOSED" ? { ...current, status: "CLOSED" } : current);
  }

  private refreshAfterClose(): void {
    if (this.retired() || this.destroyRef.destroyed) return;
    this.loadSessions();
    if (this.selected()) this.loadOperations();
  }

  // ---- presentation ---------------------------------------------------------------------------------------------

  private readonly money = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  private readonly dateTime = new Intl.DateTimeFormat("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

  formatMoney(value: number | null | undefined): string { return this.money.format(value ?? 0); }
  moneyOrDash(value: number | null | undefined): string { return value === null || value === undefined ? "—" : this.money.format(value); }
  formatDateTime(value: string | null | undefined): string {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? this.dateTime.format(date) : "—";
  }
  reference(operationId: string): string { return operationReference(operationId); }
  originLabel(origin: string): string { return origin === "POS" ? "POS" : origin === "QUOTE" ? "Cotización" : "Anterior"; }

  closeLabel(row: CashSupervisionSession): string {
    const when = this.formatDateTime(row.closedAt);
    if (row.closeMode === "ADMINISTRATIVE") return `Cierre administrativo por ${row.closedByUsername || "un administrador"} · ${when}`;
    if (row.closeMode === "OWNER") return `Cierre del cajero · ${when}`;
    return `Cerrada · ${when} · autoría no registrada`;
  }

  receiptLabel(op: CashSupervisionOperation): string {
    const type = op.receiptType === "TICKET" ? "Nota de venta" : op.receiptType === "RECEIPT" ? "Boleta" : op.receiptType === "INVOICE" ? "Factura" : null;
    const status = documentStatusLabel(op.documentStatus);
    return type ? (status ? `${type} · ${status}` : type) : "—";
  }

  operationStateLabel(op: CashSupervisionOperation, cash: CashSupervisionSession): string {
    if (op.state === "PREPARED") return cash.status === "CLOSED" ? "No ejecutable (caja cerrada)" : "Preparada";
    if (op.state === "CANCELLED") return "Cancelada";
    return op.saleId === null ? "Resultado no disponible" : "Completada";
  }

  operationTone(op: CashSupervisionOperation, cash: CashSupervisionSession): string {
    if (op.state === "PREPARED") return cash.status === "CLOSED" ? "blocked" : "pending";
    if (op.state === "CANCELLED") return "neutral";
    return op.saleId === null ? "pending" : "ok";
  }

  phaseTitle(phase: ClosePhase): string {
    switch (phase) {
      case "uncertain": return "Resultado incierto.";
      case "rejected": return "No se aplicó.";
      case "already-closed": return "Caja ya cerrada.";
      case "contention": return "Contención.";
      case "authorization": return "Error de autorización.";
      case "session": return "Sesión no verificada.";
      case "status": return "Estado consultado.";
      default: return "";
    }
  }

  statusMessage(status: CashStatusRead): string {
    switch (status.kind) {
      case "OPEN": return "La caja sigue abierta: el cierre no figura registrado. Si decides volver a intentarlo, será una acción nueva y explícita.";
      case "CLOSED_ADMINISTRATIVE": return `La caja figura cerrada administrativamente${status.byActor ? " a tu nombre" : " por otro administrador"} el ${this.formatDateTime(status.closedAt)}. El registro no indica qué solicitud la cerró.`;
      case "CLOSED_OTHER": return `La caja figura cerrada el ${this.formatDateTime(status.closedAt)} por su cajero o con un registro anterior a la atribución de cierres.`;
      case "INVALID": return "";
    }
  }
}

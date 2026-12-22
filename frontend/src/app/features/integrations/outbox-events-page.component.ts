import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, inject, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";


import { HttpContext, HttpErrorResponse } from "@angular/common/http";
import { EMPTY, Subject, Subscription, catchError, finalize, switchMap, take, takeUntil, tap, throwIfEmpty, timeout } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import {
  BOUND_AUTH_CREDENTIALS,
  BoundAuthSessionError,
  createBoundAuthContext,
} from "../../core/auth/bound-auth-context";
import { toHttpErrorMessage } from "./data/http-error-message";
import {
  OUTBOX_EVENT_STATUSES,
  OUTBOX_EVENT_TYPES,
  OutboxEventResponse,
  OutboxFilters,
  OutboxEventStatus,
  OutboxEventType,
} from "./data/outbox.models";
import { OutboxReviewService } from "./data/outbox-review.service";
import { OutboxService } from "./data/outbox.service";
import { SESSION_MARKER_KEY } from '../../core/auth/session-marker';

const PROFILE_TIMEOUT_MS = 15_000;
const OUTBOX_TIMEOUT_MS = 20_000;

type OutboxAction = "mark-published" | "retry";

interface ActionIntent {
  readonly action: OutboxAction;
  readonly event: OutboxEventResponse;
  readonly snapshot: Readonly<OutboxEventResponse>;
  dispatched: boolean;
  actorId: string | null;
}

@Component({
    selector: "app-outbox-events-page",
    imports: [CommonModule, ReactiveFormsModule, RouterLink],
    template: `
    <section class="ui-card ui-module-page outbox-events-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Integraciones</p>
          <h1 class="ui-page-title">Outbox de eventos</h1>
          <p class="ui-page-description">
            Monitorea publicacion de eventos y ejecuta acciones administrativas.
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
      @if (successMessage) {
        <p class="ui-alert ui-alert--success" role="status">
          {{ successMessage }}
        </p>
      }

      @if (loading) {
        <p role="status">{{ loadingMessage }}</p>
      }
      @if (uncertaintyMessage) {
        <p class="ui-alert" role="status">{{ uncertaintyMessage }}</p>
      }

      <section class="ui-module-section">
        <header class="ui-module-section__head">
          <h2 class="ui-module-section__title">Filtros de eventos</h2>
        </header>

        <form
          class="ui-filter-grid outbox-filters"
          [formGroup]="filtersForm"
          (ngSubmit)="applyFilters()"
        >
          <label class="ui-field">
            <span>Status</span>
            <select formControlName="status">
              <option value="">Todos</option>
              @for (status of statuses; track status) {
                <option [value]="status">
                  {{ status }}
                </option>
              }
            </select>
          </label>

          <label class="ui-field">
            <span>EventType</span>
            <select formControlName="eventType">
              <option value="">Todos</option>
              @for (eventType of eventTypes; track eventType) {
                <option [value]="eventType">
                  {{ eventType }}
                </option>
              }
            </select>
          </label>

          <div class="ui-filter-actions outbox-actions">
            <button
              type="submit"
              class="ui-button ui-button--primary"
              [disabled]="actionPending || !canView"
            >
              Filtrar
            </button>
            <button
              type="button"
              class="ui-button ui-button--secondary"
              (click)="clearFilters()"
              [disabled]="actionPending || !canView"
            >
              Limpiar
            </button>
          </div>
        </form>
      </section>

      @if (canView) {
        <section class="ui-kpi-grid">
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Eventos del listado</p>
            <p class="ui-kpi-value">{{ events.length }}</p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">PENDING</p>
            <p class="ui-kpi-value">{{ countByStatus("PENDING") }}</p>
            <p class="kpi-chip">
              <span class="ui-chip ui-chip--warning">PENDING</span>
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">PUBLISHED</p>
            <p class="ui-kpi-value">{{ countByStatus("PUBLISHED") }}</p>
            <p class="kpi-chip">
              <span class="ui-chip ui-chip--success">PUBLISHED</span>
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">FAILED</p>
            <p class="ui-kpi-value">{{ countByStatus("FAILED") }}</p>
            <p class="kpi-chip">
              <span class="ui-chip ui-chip--danger">FAILED</span>
            </p>
          </article>
        </section>
      }

      <section class="ui-module-section">
        <header class="ui-module-section__head">
          <h2 class="ui-module-section__title">Listado de eventos</h2>
        </header>

        <div class="ui-table-wrapper">
          <table class="ui-table outbox-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Evento</th>
                <th>Aggregate</th>
                <th>Status</th>
                <th>Retries</th>
                <th>Creado</th>
                <th>Publicado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              @for (row of events; track trackEvent($index, row)) {
                <tr>
                  <td>{{ row.id }}</td>
                  <td>{{ row.eventType }}</td>
                  <td>{{ row.aggregateType }}:{{ row.aggregateId }}</td>
                  <td>
                    <span class="ui-chip" [ngClass]="statusChipClass(row.status)">
                      {{ row.status }}
                    </span>
                  </td>
                  <td>{{ row.retryCount }}</td>
                  <td>{{ row.createdAt | date: "yyyy-MM-dd HH:mm" }}</td>
                  <td>
                    {{
                      row.publishedAt
                        ? (row.publishedAt | date: "yyyy-MM-dd HH:mm")
                        : "-"
                    }}
                  </td>
                  <td>
                    <div class="ui-table-actions">
                      <a
                        class="ui-button ui-button--secondary outbox-action-btn"
                        [routerLink]="['/integraciones/eventos', row.id]"
                      >
                        Ver detalle
                      </a>
                      <button
                        type="button"
                        class="ui-button ui-button--secondary outbox-action-btn"
                        [disabled]="loading || !canActOn(row)"
                        (click)="markPublished(row)"
                      >
                        {{ isUncertain(row.id) ? "Mark published (nuevo intento)" : "Mark published" }}
                      </button>
                      <button
                        type="button"
                        class="ui-button ui-button--primary outbox-action-btn"
                        [disabled]="loading || !canActOn(row)"
                        (click)="retry(row)"
                      >
                        {{ isUncertain(row.id) ? "Retry (nuevo intento)" : "Retry" }}
                      </button>
                    </div>
                  </td>
                </tr>
              }
              @if (canView && !loading && events.length === 0) {
                <tr>
                  <td colspan="8" class="ui-table__empty">
                    <div class="ui-empty-state">
                      No hay eventos para los filtros seleccionados.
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
      .outbox-filters {
        grid-template-columns: minmax(180px, 220px) minmax(220px, 1fr) auto;
      }

      .outbox-actions {
        align-self: end;
      }

      .kpi-chip {
        margin: 0;
      }

      .outbox-table {
        min-width: 1260px;
      }

      .outbox-action-btn {
        width: 100%;
        font-size: var(--font-size-xs);
        padding: 0.45rem 0.65rem;
      }

      @media (max-width: 760px) {
        .outbox-filters {
          grid-template-columns: 1fr;
        }
      }
    `,
    ]
})
export class OutboxEventsPageComponent implements OnInit, OnDestroy {
  readonly statuses = OUTBOX_EVENT_STATUSES;
  readonly eventTypes = OUTBOX_EVENT_TYPES;

  readonly filtersForm = this.formBuilder.group({
    status: [""],
    eventType: [""],
  });

  canView = false;
  events: OutboxEventResponse[] = [];
  permissionMessage = "";
  errorMessage = "";
  successMessage = "";

  private viewContext: HttpContext | null = null;
  private readonly retired$ = new Subject<void>();
  private readonly uncertain = new Set<number>();
  private readonly outcomeReview = inject(OutboxReviewService);
  private intent: ActionIntent | null = null;
  private read = new Subscription();
  private reading = false;
  private checkingProfile = true;

  get loadingMessage(): string {
    if (!this.intent) return "Consultando Outbox…";
    if (!this.intent.dispatched) return "Validando evento y permiso…";
    return this.uncertain.has(this.intent.snapshot.id) && !this.canActOn(this.intent.event)
      ? "Consultando el estado actual…"
      : "Acción enviada. Esperando respuesta…";
  }

  get loading(): boolean {
    return this.checkingProfile || this.reading || this.intent !== null;
  }

  private appliedFilters: OutboxFilters = {};

  get actionPending(): boolean {
    return this.intent !== null;
  }

  get uncertaintyMessage(): string {
    if (!this.uncertain.size) return "";
    const ids = Array.from(this.uncertain, id => "#" + id).join(", ");
    return "Resultado anterior no comprobado para " + ids
      + ". El estado consultado no identifica qué acción produjo el cambio. Revisa el evento antes de elegir un nuevo intento.";
  }

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly outboxService: OutboxService,
  ) {}

  ngOnInit(): void {
    const context = this.captureView();
    if (!context) return;
    this.authService.credentialChanges$.pipe(takeUntil(this.retired$)).subscribe(() => this.checkSession());
    this.authService.me(context).pipe(timeout(PROFILE_TIMEOUT_MS), take(1), takeUntil(this.retired$)).subscribe({
      next: user => {
        if (!this.ownsView()) return;
        if (!Array.isArray(user?.roles) || !user.roles.includes("ADMIN")) {
          this.retireView("No tienes permisos para consultar eventos de integraciones.");
          return;
        }
        this.checkingProfile = false;
        for (const event of this.outcomeReview.eventsFor(user.id) ?? []) this.uncertain.add(event);
        this.canView = true;
        this.applyFilters();
      },
      error: () => {
        if (this.ownsView()) this.retireView("No se pudo validar permisos del usuario.");
      },
    });
  }

  ngOnDestroy(): void {
    this.retireView("");
    this.retired$.complete();
  }

  private retireView(message: string): void {
    this.viewContext = null;
    this.intent = null;
    this.read.unsubscribe();
    this.retired$.next();
    this.canView = false;
    this.reading = false;
    this.checkingProfile = false;
    this.events = [];
    this.uncertain.clear();
    this.errorMessage = "";
    this.successMessage = "";
    this.permissionMessage = message;
    if (message) this.changeDetector.markForCheck();
  }

  private captureView(): HttpContext | null {
    try {
      const context = createBoundAuthContext(this.authService.getSessionId());
      this.viewContext = context;
      return context;
    } catch {
      this.retireView("No se pudo validar la sesión. Vuelve a abrir Outbox.");
      return null;
    }
  }

  @HostListener("window:storage", ["$event"])
  onStorageChange(event: StorageEvent): void {
    const owner = this.viewContext?.get(BOUND_AUTH_CREDENTIALS)?.sessionId;
    if (owner && event.storageArea === localStorage
      && (event.key === null || event.key === SESSION_MARKER_KEY)) {
      this.retireView("La sesión cambió. Vuelve a abrir Outbox.");
    }
  }

  @HostListener("window:focus")
  checkSession(): void {
    this.ownsView();
  }

  private ownsView(): boolean {
    const context = this.viewContext;
    if (!context) return false;
    try {
      if (this.authService.getSessionId() === context.get(BOUND_AUTH_CREDENTIALS)?.sessionId) return true;
    } catch {
      // An unreadable credential cannot establish ownership.
    }
    this.retireView("La sesión cambió o no se pudo verificar. Vuelve a abrir Outbox.");
    return false;
  }

  private handleAccessError(error: unknown): boolean {
    if (error instanceof BoundAuthSessionError
      || (error instanceof HttpErrorResponse && (error.status === 401 || error.status === 403))) {
      this.retireView("La sesión o el permiso ADMIN ya no están vigentes. Vuelve a abrir Outbox.");
      return true;
    }
    return false;
  }

  private hasEventIdentity(value: OutboxEventResponse | null, id: number): value is OutboxEventResponse {
    return value?.id === id && OUTBOX_EVENT_STATUSES.includes(value.status)
      && Number.isInteger(value.retryCount) && value.retryCount >= 0
      && typeof value.eventType === "string" && typeof value.aggregateType === "string"
      && typeof value.aggregateId === "string" && typeof value.payloadJson === "string"
      && typeof value.createdAt === "string"
      && (value.publishedAt === null || typeof value.publishedAt === "string")
      && (value.lastError === null || typeof value.lastError === "string");
  }

  applyFilters(): void {
    const context = this.viewContext;
    if (!context || !this.ownsView() || !this.canView || this.intent) return;

    const raw = this.filtersForm.getRawValue();
    this.appliedFilters = {
      status: raw.status ? raw.status as OutboxEventStatus : null,
      eventType: raw.eventType ? raw.eventType as OutboxEventType : null,
    };
    this.read.unsubscribe();
    const read = new Subscription();
    this.read = read;
    this.reading = true;
    this.events = [];
    this.errorMessage = "";
    this.successMessage = "";
    this.changeDetector.markForCheck();
    read.add(this.outboxService.list(this.appliedFilters, context).pipe(timeout(OUTBOX_TIMEOUT_MS), take(1)).subscribe({
      next: rows => {
        if (this.read !== read || !this.ownsView()) return;
        this.events = rows.filter(row => this.matchesFilters(row));
        this.reading = false;
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        if (this.read !== read || !this.ownsView() || this.handleAccessError(error)) return;
        this.reading = false;
        this.errorMessage = toHttpErrorMessage(error, "No se pudo cargar el listado de eventos.");
        this.changeDetector.markForCheck();
      },
    }));
  }

  clearFilters(): void {
    if (this.intent || !this.ownsView() || !this.canView) return;
    this.filtersForm.reset({ status: "", eventType: "" });
    this.applyFilters();
  }

  canActOn(event: OutboxEventResponse): boolean {
    return Number.isSafeInteger(event.id) && event.id > 0
      && (event.status === "PENDING" || event.status === "FAILED")
      && this.events.includes(event);
  }

  isUncertain(id: number): boolean {
    return this.uncertain.has(id);
  }

  trackEvent(_: number, event: OutboxEventResponse): number {
    return event.id;
  }

  markPublished(event: OutboxEventResponse): void {
    this.runAction("mark-published", event);
  }

  retry(event: OutboxEventResponse): void {
    this.runAction("retry", event);
  }

  private runAction(action: OutboxAction, event: OutboxEventResponse): void {
    const context = this.viewContext;
    if (!context || !this.ownsView() || !this.canView || this.loading || !event
      || !this.canActOn(event)) return;

    const intent: ActionIntent = { action, event, snapshot: { ...event }, dispatched: false, actorId: null };
    this.intent = intent;
    this.errorMessage = "";
    this.successMessage = "";
    const { id } = intent.snapshot;

    this.outboxService.getById(id, context).pipe(
      timeout(OUTBOX_TIMEOUT_MS),
      take(1),
      switchMap(current => {
        if (!this.ownsIntent(intent)) return EMPTY;
        if (!this.hasEventIdentity(current, id)) {
          this.replaceRow(id, null);
          this.errorMessage = "No se pudo comprobar la identidad del evento. Vuelve a consultar su estado.";
          return EMPTY;
        }
        const { snapshot } = intent;
        if (current.status !== snapshot.status || current.retryCount !== snapshot.retryCount
          || current.eventType !== snapshot.eventType || current.aggregateType !== snapshot.aggregateType
          || current.aggregateId !== snapshot.aggregateId || current.status === "PUBLISHED") {
          this.replaceRow(id, current);
          this.errorMessage = "El evento cambió. Revisa su estado actual antes de decidir.";
          return EMPTY;
        }
        return this.authService.me(context).pipe(timeout(PROFILE_TIMEOUT_MS), take(1));
      }),
      switchMap(user => {
        if (!this.ownsIntent(intent) || this.viewContext !== context) return EMPTY;
        if (!Array.isArray(user?.roles) || !user.roles.includes("ADMIN")) {
          this.retireView("El permiso ADMIN ya no está vigente. Vuelve a abrir Outbox.");
          return EMPTY;
        }
        intent.actorId = user.id;
        intent.dispatched = true;
        const request = intent.action === "retry"
          ? this.outboxService.retry(id, context)
          : this.outboxService.markPublished(id, context);
        return request.pipe(
          timeout(OUTBOX_TIMEOUT_MS),
          take(1),
          throwIfEmpty(() => new Error("Missing Outbox response")),
          switchMap(updated => {
            if (!this.ownsIntent(intent)) return EMPTY;
            if (!this.hasEventIdentity(updated, id)
              || (intent.action === "mark-published" && updated.status !== "PUBLISHED")) {
              return this.reconcile(id, context);
            }
            intent.dispatched = false;
            this.replaceRow(id, updated);
            if (intent.action === "retry" && updated.status !== "PUBLISHED") {
              this.errorMessage = "Retry ejecutado. El estado devuelto es " + updated.status
                + "." + (updated.lastError ? " " + updated.lastError : "");
            } else {
              this.successMessage = intent.action === "retry"
                ? "Retry ejecutado. El evento #" + id + " quedó en estado PUBLISHED."
                : "Evento #" + id + " marcado como publicado.";
            }
            return EMPTY;
          }),
          catchError((error: unknown) => {
            if (!this.ownsIntent(intent) || this.handleAccessError(error)) return EMPTY;
            if (error instanceof HttpErrorResponse && error.status >= 400
              && error.status < 500 && error.status !== 408) {
              intent.dispatched = false;
              this.errorMessage = toHttpErrorMessage(error, "El servidor rechazó la acción de Outbox.");
              return EMPTY;
            }
            if (error instanceof HttpErrorResponse && (error.status === 0 || error.status >= 500)) {
              if (intent.actorId) this.outcomeReview.record(intent.actorId, id);
              this.uncertain.add(id);
              this.errorMessage = "Resultado anterior no comprobado. Verifica la sesión y consulta el evento antes de actuar.";
              return EMPTY;
            }
            return this.reconcile(id, context);
          }),
        );
      }),
      catchError((error: unknown) => {
        if (this.ownsIntent(intent) && !this.handleAccessError(error)) {
          if (error instanceof HttpErrorResponse && error.status === 404) {
            this.replaceRow(id, null);
          }
          this.errorMessage = "No se pudo validar el evento o el permiso ADMIN. No se envió la acción.";
        }
        return EMPTY;
      }),
      takeUntil(this.retired$),
      finalize(() => {
        if (intent.dispatched && intent.actorId) this.outcomeReview.record(intent.actorId, id);
        if (this.intent === intent) {
          this.intent = null;
          this.changeDetector.markForCheck();
        }
      }),
    ).subscribe();
  }

  private ownsIntent(intent: ActionIntent): boolean {
    return this.intent === intent && this.ownsView() && this.canActOn(intent.event);
  }

  private reconcile(id: number, context: HttpContext) {
    this.uncertain.add(id);
    const index = this.events.findIndex(row => row.id === id);
    this.replaceRow(id, null);
    this.errorMessage = "No se pudo comprobar el resultado. Consultando el estado actual.";
    return this.outboxService.getById(id, context).pipe(
      timeout(OUTBOX_TIMEOUT_MS),
      take(1),
      tap(current => {
        if (!this.ownsView()) return;
        if (!this.hasEventIdentity(current, id)) {
          this.recoveryFailed();
          return;
        }
        if (this.matchesFilters(current)) {
          this.events = [...this.events.slice(0, index), current, ...this.events.slice(index)];
        }
        this.errorMessage = "";
      }),
      catchError((error: unknown) => {
        if (this.ownsView() && !this.handleAccessError(error)) this.recoveryFailed();
        return EMPTY;
      }),
    );
  }

  private recoveryFailed(): void {
    this.errorMessage = "No se pudo consultar el estado actual. Vuelve a aplicar los filtros antes de actuar.";
  }

  private matchesFilters(event: OutboxEventResponse): boolean {
    const { status, eventType } = this.appliedFilters;
    return (!status || event.status === status) && (!eventType || event.eventType === eventType);
  }

  private replaceRow(id: number, updated: OutboxEventResponse | null): void {
    this.events = this.events.flatMap(row => {
      if (row.id !== id) return [row];
      return updated && this.matchesFilters(updated) ? [updated] : [];
    });
  }

  statusChipClass(status: OutboxEventStatus): string {
    if (status === "PUBLISHED") return "ui-chip--success";
    if (status === "FAILED") return "ui-chip--danger";
    return "ui-chip--warning";
  }

  countByStatus(status: OutboxEventStatus): number {
    return this.events.filter(event => event.status === status).length;
  }
}

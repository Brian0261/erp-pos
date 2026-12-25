import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, inject, ChangeDetectionStrategy } from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";


import { HttpContext, HttpErrorResponse } from "@angular/common/http";
import { EMPTY, Subject, Subscription, catchError, distinctUntilChanged, finalize, map, switchMap, take, takeUntil, tap, throwIfEmpty, timeout } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import {
  BOUND_AUTH_CREDENTIALS,
  BoundAuthSessionError,
  createBoundAuthContext,
} from "../../core/auth/bound-auth-context";
import { toHttpErrorMessage } from "./data/http-error-message";
import { OUTBOX_EVENT_STATUSES, OutboxEventResponse } from "./data/outbox.models";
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
    selector: "app-outbox-event-detail-page",
    imports: [CommonModule, RouterLink],
    template: `
    <section class="ui-card ui-module-page outbox-event-detail-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Integraciones</p>
          <h1 class="ui-page-title">Detalle de evento outbox</h1>
          <p class="ui-page-description">
            Inspeccion y acciones administrativas del evento.
          </p>
        </div>
        <a
          class="ui-button ui-button--secondary"
          routerLink="/integraciones/eventos"
        >
          Volver al listado
        </a>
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

      @if (resultUncertain) {
        <p class="ui-alert" role="status">
          El resultado anterior no se pudo comprobar. El estado consultado no identifica
          qué acción produjo el cambio. Revisa el evento antes de elegir un nuevo intento.
        </p>
      }
      @if (canView && !loading && !event && errorMessage && routeId) {
        <button type="button" class="ui-button ui-button--secondary"
          (click)="refreshEvent()">
          Consultar estado actual
        </button>
      }

      @if (event) {
        <section class="ui-kpi-grid">
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">ID</p>
            <p class="ui-kpi-value">#{{ event.id }}</p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Status</p>
            <p class="status-wrap">
              <span class="ui-chip" [ngClass]="statusChipClass(event.status)">
                {{ event.status }}
              </span>
            </p>
          </article>
          <article class="ui-kpi-card">
            <p class="ui-kpi-label">Retries</p>
            <p class="ui-kpi-value">{{ event.retryCount }}</p>
          </article>
        </section>
      }

      @if (event) {
        <section class="detail-grid">
          <article class="ui-module-section">
            <header class="ui-module-section__head">
              <h2 class="ui-module-section__title">Metadatos del evento</h2>
            </header>

            <p class="meta-row">
              <span class="meta-label">EventType</span>{{ event.eventType }}
            </p>
            <p class="meta-row">
              <span class="meta-label">Aggregate</span
              >{{ event.aggregateType }}:{{ event.aggregateId }}
            </p>
            <p class="meta-row">
              <span class="meta-label">Creado</span
              >{{ event.createdAt | date: "yyyy-MM-dd HH:mm" }}
            </p>
            <p class="meta-row">
              <span class="meta-label">Publicado</span>
              {{
                event.publishedAt
                  ? (event.publishedAt | date: "yyyy-MM-dd HH:mm")
                  : "-"
              }}
            </p>
            <p class="meta-row meta-row--error">
              <span class="meta-label">Last error</span>
              {{ event.lastError || "-" }}
            </p>
          </article>

          <article class="ui-module-section payload-panel">
            <header class="ui-module-section__head">
              <h2 class="ui-module-section__title">Payload JSON</h2>
            </header>
            <pre class="payload-content">{{ event.payloadJson }}</pre>
          </article>
        </section>
      }

      @if (event) {
        <section class="ui-module-section">
          <header class="ui-module-section__head">
            <h2 class="ui-module-section__title">Acciones administrativas</h2>
          </header>

          <div class="detail-actions">
            <a
              class="ui-button ui-button--secondary"
              routerLink="/integraciones/eventos"
            >
              Volver al listado
            </a>
            <button
              type="button"
              class="ui-button ui-button--secondary"
              [disabled]="loading || !canActOn(event)"
              (click)="markPublished(event)"
            >
              {{ resultUncertain ? "Mark published (nuevo intento)" : "Mark published" }}
            </button>
            <button
              type="button"
              class="ui-button ui-button--primary"
              [disabled]="loading || !canActOn(event)"
              (click)="retry(event)"
            >
              {{ resultUncertain ? "Retry (nuevo intento)" : "Retry" }}
            </button>
          </div>
        </section>
      }

      @if (event) {
        <section class="ui-module-section">
          <header class="ui-module-section__head">
            <h2 class="ui-module-section__title">Operacion segura</h2>
          </header>
          <p class="operation-note">
            Mark published y Retry mantienen el contrato actual con backend.
            Ejecuta acciones solo cuando el contexto operativo lo permita.
          </p>
        </section>
      }
    </section>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .detail-grid {
        display: flex;
        gap: var(--space-3);
        align-items: stretch;
      }

      .detail-grid > * {
        flex: 1;
      }

      .status-wrap {
        margin: 0;
      }

      .meta-row {
        margin: 0;
        display: grid;
        gap: 0.2rem;
      }

      .meta-label {
        font-size: var(--font-size-xs);
        color: var(--color-text-secondary);
        text-transform: uppercase;
        letter-spacing: 0.08em;
        font-weight: 700;
      }

      .meta-row--error {
        color: var(--color-danger);
      }

      .payload-panel {
        min-width: 0;
      }

      .payload-content {
        margin: 0;
        white-space: pre-wrap;
        word-break: break-word;
        background: #0f172a;
        color: #e2e8f0;
        border-radius: var(--radius-sm);
        padding: var(--space-3);
        max-height: 420px;
        overflow: auto;
      }

      .detail-actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
      }

      .operation-note {
        margin: 0;
        color: var(--color-text-secondary);
      }

      @media (max-width: 900px) {
        .detail-grid {
          flex-direction: column;
        }
      }
    `,
    ]
})
export class OutboxEventDetailPageComponent implements OnInit, OnDestroy {
  event: OutboxEventResponse | null = null;
  canView = false;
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

  private readonly routeEnded$ = new Subject<void>();
  protected routeId = 0;

  get resultUncertain(): boolean {
    return this.uncertain.has(this.routeId);
  }

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly route: ActivatedRoute,
    private readonly authService: AuthService,
    private readonly outboxService: OutboxService,
  ) {}

  ngOnInit(): void {
    const context = this.captureView();
    if (!context) return;
    this.authService.credentialChanges$.pipe(takeUntil(this.retired$)).subscribe(() => this.checkSession());

    this.route.paramMap.pipe(
      map(params => params.get("id")),
      distinctUntilChanged(),
      takeUntil(this.retired$),
    ).subscribe(id => this.changeEvent(id));

    this.authService.me(context).pipe(timeout(PROFILE_TIMEOUT_MS), take(1), takeUntil(this.retired$)).subscribe({
      next: user => {
        if (!this.ownsView()) return;
        if (!Array.isArray(user?.roles) || !user.roles.includes("ADMIN")) {
          this.retireView("No tienes permisos para consultar eventos de integraciones.");
          return;
        }
        for (const event of this.outcomeReview.eventsFor(user.id) ?? []) this.uncertain.add(event);
        this.canView = true;
        this.checkingProfile = false;
        this.loadEvent();
      },
      error: () => {
        if (this.ownsView()) this.retireView("No se pudo validar permisos del usuario.");
      },
    });
  }

  ngOnDestroy(): void {
    this.retireView("");
    this.retired$.complete();
    this.routeEnded$.complete();
  }

  private retireView(message: string): void {
    this.viewContext = null;
    this.cancelRoute();
    this.retired$.next();
    this.canView = false;
    this.checkingProfile = false;
    this.uncertain.clear();
    this.permissionMessage = message;
    if (message) this.changeDetector.markForCheck();
  }

  private cancelRoute(): void {
    if (this.intent?.dispatched) this.uncertain.add(this.intent.snapshot.id);
    this.intent = null;
    this.routeEnded$.next();
    this.read.unsubscribe();
    this.reading = false;
    this.event = null;
    this.errorMessage = "";
    this.successMessage = "";
  }

  private changeEvent(rawId: string | null): void {
    this.cancelRoute();
    const id = Number(rawId);
    this.routeId = Number.isSafeInteger(id) && id > 0 && /^\d+$/.test(rawId ?? "") ? id : 0;
    if (this.ownsView() && this.canView) this.loadEvent();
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

  refreshEvent(): void {
    if (!this.loading) this.loadEvent();
  }

  private loadEvent(): void {
    const context = this.viewContext;
    if (!context || !this.ownsView() || !this.canView) return;
    const id = this.routeId;
    if (!id) {
      this.errorMessage = "ID de evento inválido.";
      return;
    }

    this.read.unsubscribe();
    const read = new Subscription();
    this.read = read;
    this.reading = true;
    this.event = null;
    this.errorMessage = "";
    this.successMessage = "";
    this.changeDetector.markForCheck();
    read.add(this.outboxService.getById(id, context).pipe(timeout(OUTBOX_TIMEOUT_MS), take(1)).subscribe({
      next: response => {
        if (this.read !== read || this.routeId !== id || !this.ownsView()) return;
        this.reading = false;
        if (!this.hasEventIdentity(response, id)) {
          this.errorMessage = "La respuesta no corresponde al evento solicitado.";
          this.changeDetector.markForCheck();
          return;
        }
        this.event = response;
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        if (this.read !== read || this.routeId !== id || !this.ownsView() || this.handleAccessError(error)) return;
        this.reading = false;
        this.errorMessage = toHttpErrorMessage(error, "No se pudo cargar el detalle del evento.");
        this.changeDetector.markForCheck();
      },
    }));
  }

  canActOn(event: OutboxEventResponse): boolean {
    return this.event === event && this.routeId === event.id
      && (event.status === "PENDING" || event.status === "FAILED");
  }

  markPublished(event = this.event): void {
    this.runAction("mark-published", event);
  }

  retry(event = this.event): void {
    this.runAction("retry", event);
  }

  private runAction(action: OutboxAction, event: OutboxEventResponse | null): void {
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
          this.event = null;
          this.errorMessage = "No se pudo comprobar la identidad del evento. Vuelve a consultar su estado.";
          return EMPTY;
        }
        const { snapshot } = intent;
        if (current.status !== snapshot.status || current.retryCount !== snapshot.retryCount
          || current.eventType !== snapshot.eventType || current.aggregateType !== snapshot.aggregateType
          || current.aggregateId !== snapshot.aggregateId || current.status === "PUBLISHED") {
          this.event = current;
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
            this.event = updated;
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
            this.event = null;
          }
          this.errorMessage = "No se pudo validar el evento o el permiso ADMIN. No se envió la acción.";
        }
        return EMPTY;
      }),
      takeUntil(this.routeEnded$),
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
    this.event = null;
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
        this.event = current;
        this.errorMessage = "";
      }),
      catchError((error: unknown) => {
        if (this.ownsView() && !this.handleAccessError(error)) this.recoveryFailed();
        return EMPTY;
      }),
    );
  }

  private recoveryFailed(): void {
    this.errorMessage = "No se pudo consultar el estado actual. Selecciona Consultar estado actual antes de actuar.";
  }

  statusChipClass(status: string): string {
    if (status === "PUBLISHED") return "ui-chip--success";
    if (status === "FAILED") return "ui-chip--danger";
    return "ui-chip--warning";
  }
}

import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, inject, Component, DoCheck, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Subscription } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import { BoundAuthSessionError, createBoundAuthContext } from "../../core/auth/bound-auth-context";

interface ReportShortcut {
  title: string;
  description: string;
  route: string;
  roles: string[];
}

@Component({
    selector: "app-reports-dashboard-page",
    imports: [CommonModule, RouterLink],
    template: `
    <section class="ui-card ui-module-page reports-dashboard-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Centro de indicadores InkToy</p>
          <h1 class="ui-page-title">Reportes operativos</h1>
          <p class="ui-page-description">
            Accede a cada vista de control y consulta indicadores clave del MVP
            con filtros por periodo, estado o entidad.
          </p>
        </div>
      </header>

      @if (permissionMessage) {
        <p class="ui-alert ui-alert--error">
          {{ permissionMessage }}
        </p>
      }

      @if (cards.length > 0) {
        <section class="cards-grid">
          @for (card of cards; track card.route) {
            <a class="report-card" [routerLink]="card.route">
              <p class="report-card__kicker">Reporte</p>
              <h2>{{ card.title }}</h2>
              <p class="report-card__description">{{ card.description }}</p>
              <span class="ui-chip ui-chip--info report-card__chip"
                >Abrir vista</span
              >
            </a>
          }
        </section>
      } @else {
        <div class="ui-module-section">
          <p class="ui-empty-state">
            No hay reportes habilitados para tu rol en esta sesion.
          </p>
        </div>
      }

      @if (cards.length > 0) {
        <section class="ui-module-section quick-guide">
          <header class="ui-module-section__head">
            <h2 class="ui-module-section__title">Guia rapida</h2>
          </header>
          <p class="quick-guide__text">
            Accede a indicadores clave del MVP y consulta por filtros.
          </p>
        </section>
      }

      @if (cards.length > 0) {
        <section class="hint-row">
          <p class="hint-row__item">
            Prioriza reportes con impacto diario: ventas, caja y comprobantes.
          </p>
          <p class="hint-row__item">
            Usa filtros de fecha para reducir ruido y detectar variaciones.
          </p>
        </section>
      }
    </section>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .cards-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(220px, 1fr));
        gap: var(--space-3);
      }

      .report-card {
        display: grid;
        gap: var(--space-2);
        text-decoration: none;
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background:
          linear-gradient(
            180deg,
            rgba(18, 23, 184, 0.05) 0%,
            rgba(18, 23, 184, 0) 58%
          ),
          var(--color-bg-surface);
        padding: var(--space-3);
        transition:
          transform 120ms ease,
          box-shadow 120ms ease,
          border-color 120ms ease;
      }

      .report-card:hover {
        transform: translateY(-2px);
        border-color: rgba(18, 23, 184, 0.4);
        box-shadow: var(--shadow-md);
      }

      .report-card h2 {
        margin: 0;
        font-size: 1.04rem;
      }

      .report-card__kicker {
        margin: 0;
        color: var(--color-text-secondary);
        font-size: var(--font-size-xs);
        text-transform: uppercase;
        letter-spacing: 0.08em;
        font-weight: 700;
      }

      .report-card__description {
        margin: 0;
        color: var(--color-text-secondary);
      }

      .report-card__chip {
        width: fit-content;
      }

      .quick-guide__text {
        margin: 0;
        color: var(--color-text-secondary);
      }

      .hint-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: var(--space-3);
      }

      .hint-row__item {
        margin: 0;
        border: 1px dashed var(--color-border-strong);
        border-radius: var(--radius-md);
        padding: var(--space-3);
        color: var(--color-text-secondary);
        background: var(--color-bg-soft);
      }

      @media (max-width: 960px) {
        .cards-grid,
        .hint-row {
          grid-template-columns: 1fr 1fr;
        }
      }

      @media (max-width: 640px) {
        .cards-grid,
        .hint-row {
          grid-template-columns: 1fr;
        }
      }
    `,
    ]
})
export class ReportsDashboardPageComponent implements OnInit, DoCheck, OnDestroy {
  private credential: string | null = null;
  private readonly reads = new Subscription();

  private readonly allShortcuts: ReportShortcut[] = [
    {
      title: "Ventas",
      description: "Total, ticket promedio, metodos de pago y ventas por dia.",
      route: "/reportes/ventas",
      roles: ["ADMIN", "SUPERVISOR"],
    },
    {
      title: "Caja",
      description: "Resumen de apertura, cierre y diferencias por sesion.",
      route: "/reportes/caja",
      roles: ["ADMIN", "SUPERVISOR"],
    },
    {
      title: "Stock bajo",
      description: "Productos con stock actual por debajo del umbral.",
      route: "/reportes/stock-bajo",
      roles: ["ADMIN", "SUPERVISOR", "ALMACENERO"],
    },
    {
      title: "Movimientos de inventario",
      description: "Entradas/salidas con filtros por producto y almacen.",
      route: "/reportes/movimientos-inventario",
      roles: ["ADMIN", "SUPERVISOR", "ALMACENERO"],
    },
    {
      title: "Compras",
      description: "Totales de compras y distribucion por proveedor.",
      route: "/reportes/compras",
      roles: ["ADMIN", "SUPERVISOR"],
    },
    {
      title: "Productos mas vendidos",
      description: "Ranking por cantidad vendida y monto total.",
      route: "/reportes/productos-mas-vendidos",
      roles: ["ADMIN", "SUPERVISOR"],
    },
    {
      title: "Cotizaciones",
      description: "Totales, conversiones, cancelaciones y tasa.",
      route: "/reportes/cotizaciones",
      roles: ["ADMIN", "SUPERVISOR"],
    },
    {
      title: "Comprobantes",
      description: "Resumen por estado/tipo de documentos electronicos.",
      route: "/reportes/comprobantes",
      roles: ["ADMIN", "SUPERVISOR"],
    },
  ];

  cards: ReportShortcut[] = [];
  permissionMessage = "";

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(private readonly authService: AuthService) {}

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

        this.cards = this.allShortcuts.filter((shortcut) =>
          user.roles.some((role) => shortcut.roles.includes(role)),
        );

        if (this.cards.length === 0) {
          this.permissionMessage =
            "No tienes permisos para consultar reportes operativos.";
        }
        this.changeDetector.markForCheck();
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
    this.cards = [];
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
}

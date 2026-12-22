import { CommonModule } from "@angular/common";
import { HttpContext, HttpErrorResponse } from "@angular/common/http";
import { afterNextRender, Injector, ChangeDetectorRef, inject, Component, DoCheck, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { catchError, forkJoin, map, Observable, of, Subscription, take, throwError, timeout } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import { BoundAuthSessionError } from "../../core/auth/bound-auth-context";
import { ConfirmDialogService, ConfirmDialogState } from "../../shared/dialogs/confirm-dialog.service";
import {
  EcommerceAdminOnlineProfileStatusResponse,
  OnlinePublicationStatus,
} from "../ecommerce-admin/data/ecommerce-admin.models";
import { EcommerceAdminService } from "../ecommerce-admin/data/ecommerce-admin.service";
import { Category, Product, Unit } from "./data/catalog.models";
import { CategoryService } from "./data/category.service";
import { CatalogActionReviewService } from "./data/catalog-action-review.service";
import { CatalogReadOwner } from "./data/catalog-read-owner";
import { sensitiveAction } from "../../shared/security/sensitive-action";
import { ConfirmationDialogComponent } from "../../shared/security/confirmation-dialog.component";
import { DeletionReview, ProductListFilters, ProductService } from "./data/product.service";
import { toHttpErrorMessage } from "./data/http-error-message";
import { UnitService } from "./data/unit.service";

type CatalogActionKind = "deactivate" | "create-profile";
type ActionIntent = Readonly<{
  kind: CatalogActionKind;
  id: number;
  row: Product;
  onlineStatus: EcommerceAdminOnlineProfileStatusResponse | undefined;
  list: Subscription;
  context: HttpContext;
}>;
type CatalogAction = {
  intent: ActionIntent;
  phase: "prepared" | "confirming" | "checking" | "sent" | "uncertain" | "conflict";
  dialog?: ConfirmDialogState;
  check?: Subscription;
};

const ACTION_TIMEOUT_MS = 15_000;
const UNCERTAIN_ACTION = "No se pudo confirmar el resultado. Verifica el estado actual antes de volver a actuar.";

@Component({
    selector: "app-products-page",
    imports: [CommonModule, ReactiveFormsModule, RouterLink, ConfirmationDialogComponent],
    template: `
    <section class="ui-card catalog-page">
      <header class="ui-page-head">
        <div class="page-copy">
          <h1 #viewHeading class="ui-page-title" tabindex="-1">Productos</h1>
        </div>
        <div class="header-actions">
          @if (isAdmin) {
            <a
              routerLink="/catalogo/productos/importar"
              class="ui-button ui-button--secondary"
              >Importar productos</a
            >
          }
          @if (canView) {
            <a
              routerLink="/catalogo/productos/nuevo"
              class="ui-button ui-button--primary"
              >Crear producto</a
            >
          }
        </div>
      </header>
      @if (isAdmin && removal.pending() && !removal.waiting()) {
        <div role="alert" class="ui-alert ui-alert--error">
          No pudimos confirmar la eliminación. Verifica el resultado antes de intentarlo nuevamente.
          Referencia {{ removal.pending()?.id }}
          <button type="button" class="ui-button ui-button--secondary" (click)="verifyRemoval()">Verificar eliminación</button>
        </div>
      }
      @if (deletion; as d) {
        <app-sensitive-dialog [title]="d.info.eligible ? 'Eliminar producto definitivamente' : 'No se puede eliminar este producto'"
          [label]="d.info.eligible ? 'Eliminar definitivamente' : d.info.active ? 'Desactivar producto' : ''"
          [busy]="removal.waiting()" [error]="removal.error()" [danger]="d.info.eligible"
          [requiresPassword]="d.info.eligible" (cancelled)="dismissDeletion()" (verified)="confirmDeletion($event)">
          <p><strong>{{ d.info.name }}</strong><br>SKU {{ d.info.sku }} · {{ d.info.active ? "Activo" : "Inactivo" }}</p>
          @if (d.info.eligible) {
            <p>Este producto se eliminará del catálogo de forma permanente. Solo se pueden eliminar productos sin historial comercial ni dependencias.</p>
            <strong>Esta acción no se puede deshacer.</strong>
          } @else {
            @if (d.info.reasons.includes("INCOMPLETE_HISTORY")) {
              <p>La eliminación definitiva está bloqueada en el catálogo porque hay operaciones históricas cuyos productos no se pueden verificar.</p>
            }
            @if (blockReason(d.info.reasons); as reason) {
              <p>{{ reason }}</p>
            }
            <p>{{ d.info.active ? "Puedes desactivarlo para evitar nuevos usos y conservar su historial." :
              "El producto ya está inactivo. Debe conservarse su historial." }}</p>
          }
        </app-sensitive-dialog>
      }

      @if (canView) {
        <form [formGroup]="searchForm" (ngSubmit)="onSearch()" class="search-panel">
          <div class="search-panel__primary">
            <label class="search-field search-field--query">
              <span>Busqueda rapida</span>
              <input
                type="text"
                formControlName="q"
                placeholder="Nombre, SKU o codigo de barras"
              />
            </label>

            <div class="search-actions">
              <button type="submit" class="ui-button ui-button--primary">
                Buscar
              </button>
              <button
                type="button"
                class="ui-button ui-button--secondary"
                (click)="clearSearch()"
              >
                Limpiar
              </button>
            </div>
          </div>

          <div class="search-panel__secondary">
            <label class="search-field">
              <span>Categoria</span>
              <select formControlName="categoryId" (change)="applySelectFilters()">
                <option value="">Todas</option>
                @for (category of categories; track category) {
                  <option [value]="category.id">
                    {{ category.name }}
                  </option>
                }
              </select>
            </label>

            <label class="search-field">
              <span>Estado</span>
              <select formControlName="active" (change)="applySelectFilters()">
                <option value="">Todos</option>
                <option value="true">Activo</option>
                <option value="false">Inactivo</option>
              </select>
            </label>

            <label class="search-field">
              <span>Codigo de barras</span>
              <select formControlName="barcodeStatus" (change)="applySelectFilters()">
                <option value="">Todos</option>
                <option value="WITH_BARCODE">Con codigo</option>
                <option value="WITHOUT_BARCODE">Sin codigo</option>
              </select>
            </label>
          </div>
        </form>
      }

      <div role="status" aria-atomic="true" data-status="view" [class.ui-live-empty]="!loading && !statusMessage">
        @if (loading || statusMessage) {
          <p class="ui-alert ui-alert--info">{{ statusMessage || "Cargando productos…" }}</p>
        }
      </div>
      <div role="status" aria-atomic="true" data-status="references" [class.ui-live-empty]="!referenceMessage">
        @if (referenceMessage) {
          <p class="ui-alert ui-alert--info">{{ referenceMessage }}</p>
        }
      </div>
      <div role="status" aria-atomic="true" data-status="action" [class.ui-live-empty]="!actionNotice">
        @if (actionNotice) {
          <p class="ui-alert" [class.ui-alert--info]="actionPending" [class.ui-alert--success]="!actionPending">{{ actionNotice }}</p>
        }
      </div>
      <div role="alert" aria-atomic="true" [class.ui-live-empty]="!actionError">
        @if (actionError) {
          <p class="ui-alert ui-alert--error">{{ actionError }}</p>
        }
      </div>
      @if (actionUncertain) {
        <div>
          <button type="button" class="ui-button ui-button--secondary" [disabled]="checkingOutcome" data-verify-catalog-action (click)="verifyActionOutcome()">
            Verificar estado
          </button>
        </div>
      }
      @if (actionPending && !actionUncertain) {
        <p class="ui-muted">Acción de catálogo en curso.</p>
      }
      <div role="alert" aria-atomic="true" data-alert="read" [class.ui-live-empty]="!errorMessage">
        @if (errorMessage) {
          <p class="ui-alert ui-alert--error">{{ errorMessage }}</p>
        }
      </div>
      @if (reviewOnlineProfileProductId) {
        <p class="ui-alert ui-alert--info">
          El producto ya tiene un perfil online.
          <a [routerLink]="['/ecommerce-admin/perfiles', reviewOnlineProfileProductId]">
            Revisar perfil online
          </a>
        </p>
      }

      @if (canView && !loading && !dirtySearch && !listFailed) {
        <div class="ui-table-wrapper table-scroll">
          <table class="ui-table catalog-table">
            <colgroup>
              <col class="col-sku" />
              <col class="col-barcode" />
              <col class="col-name" />
              <col class="col-category" />
              <col class="col-unit" />
              <col class="col-price" />
              <col class="col-state" />
              <col class="col-ecommerce" />
              <col class="col-actions" />
            </colgroup>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Codigo de barras</th>
                <th>Nombre</th>
                <th>Categoria</th>
                <th>Unidad</th>
                <th class="cell-right">Precio venta</th>
                <th>Estado</th>
                <th>Ecommerce</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              @for (product of products; track product) {
                <tr>
                  <td class="cell-code">{{ product.sku }}</td>
                  <td class="cell-code">{{ barcodeLabel(product.barcode) }}</td>
                  <td class="cell-name" [title]="product.name">{{ product.name }}</td>
                  <td>{{ categoryLabel(product.categoryId) }}</td>
                  <td>{{ unitLabel(product.unitId) }}</td>
                  <td class="cell-right">
                    S/ {{ product.salePrice | number: "1.2-2" }}
                  </td>
                  <td>
                    <span
                      class="ui-badge"
                      [class.ui-badge--success]="product.active"
                      [class.ui-badge--danger]="!product.active"
                    >
                      {{ product.active ? "Activo" : "Inactivo" }}
                    </span>
                  </td>
                  <td>
                    <span
                      class="online-status-badge"
                      [ngClass]="onlineProfileBadgeClass(product.id)"
                      [title]="onlineProfileBadgeTitle(product.id)"
                    >
                      {{ onlineProfileBadgeLabel(product.id) }}
                    </span>
                  </td>
                  <td class="actions">
                    <a
                      class="ui-button ui-button--secondary"
                      [routerLink]="['/catalogo/productos', product.id, 'editar']"
                    >
                      Editar
                    </a>
                    @if (hasOnlineProfile(product.id)) {
                      <a
                        class="ui-button ui-button--secondary"
                        [routerLink]="['/ecommerce-admin/perfiles', product.id]"
                        title="Revisar perfil online"
                      >
                        Revisar
                      </a>
                    }
                    @if (canCreateOnlineProfile(product.id)) {
                      <button
                         type="button"
                         class="ui-button ui-button--secondary"
                          [disabled]="loading || loadingOnlineStatuses" [attr.aria-disabled]="actionPending || null"
                          (click)="createOnlineProfile(product)"
                          title="Crear perfil online"
                        >
                        Crear perfil
                      </button>
                    }
                    <button
                       type="button"
                       class="ui-button ui-button--secondary action-deactivate"
                       [disabled]="loading || !product.active || !isAdmin" [attr.aria-disabled]="actionPending || null"
                       (click)="deactivate(product)"
                     >
                      Desactivar
                    </button>
                    @if (isAdmin) {
                      <button type="button" class="ui-button ui-button--secondary delete-product"
                        [disabled]="loading || ordinaryActionPending || !!removal.pending() || removal.waiting()"
                        [attr.aria-disabled]="actionPending || !!removal.pending() || removal.waiting()"
                        [attr.aria-label]="'Eliminar definitivamente ' + product.name"
                        title="Eliminar definitivamente" (click)="reviewDeletion(product)">
                        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
                             stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                        </svg>
                      </button>
                    }
                  </td>
                </tr>
              }
              @if (products.length === 0) {
                <tr>
                  <td colspan="9" class="ui-table__empty">
                    <div class="ui-empty-state">No hay productos para mostrar.</div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      @if (canView && !loading && !dirtySearch && !listFailed) {
        <footer class="pagination">
          <p class="ui-muted pagination-copy">
            Pagina {{ page + 1 }} de {{ totalPages }} -
            {{ totalElements }} resultados
          </p>

          <div class="pagination-actions">
            @if (totalPages > 1) {
              <div class="page-jump">
                <label class="page-jump__label" for="pageJumpInput">Ir a pág.</label>
                <input
                  id="pageJumpInput"
                  class="page-jump__input"
                  type="text"
                  inputmode="numeric"
                  pattern="[0-9]*"
                  [value]="pageJumpValue"
                  (input)="onPageJumpInput($event)"
                  (keydown)="onPageJumpKeydown($event)"
                  [attr.aria-invalid]="!isPageJumpValid()"
                  [disabled]="loading"
                />
                <button
                  type="button"
                  class="ui-button ui-button--secondary page-jump__button"
                  (click)="goToPageJump()"
                  [disabled]="!isPageJumpValid() || loading"
                >
                  Ir
                </button>
              </div>
            }

            <button
              type="button"
              class="ui-button ui-button--secondary"
              (click)="previousPage()"
              [disabled]="page === 0 || loading"
            >
              Anterior
            </button>
            <button
              type="button"
              class="ui-button ui-button--secondary"
              (click)="nextPage()"
              [disabled]="page + 1 >= totalPages || loading"
            >
              Siguiente
            </button>
          </div>
        </footer>
      }
    </section>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .ui-live-empty { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

      .catalog-page {
        padding: var(--space-5) var(--space-5) 0.55rem;
        display: grid;
        gap: 0;
        min-height: 100%;
      }

      .ui-page-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: var(--space-4);
        flex-wrap: wrap;
        padding-top: var(--space-2);
        padding-bottom: 0.1rem;
      }

      .page-copy {
        display: grid;
        gap: 0.5rem;
        margin-bottom: 0;
      }

      .ui-page-title,
      .ui-page-description {
        margin: 0;
      }

      .ui-page-title {
        line-height: 1.1;
      }

      .search-panel {
        display: grid;
        gap: var(--space-3);
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-soft);
        padding: var(--space-3);
        margin-top: 0.35rem;
        --catalog-control-height: 2.75rem;
      }

      .search-panel__primary {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: var(--space-3);
        align-items: end;
      }

      .search-panel__secondary {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: var(--space-3);
        align-items: end;
      }

      .search-field {
        display: grid;
        gap: var(--space-1);
      }

      .search-field--query {
        min-width: 0;
      }

      .search-field span {
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
        font-weight: 700;
      }

      .search-field input {
        min-width: 0;
        padding: 0.6rem 0.7rem;
        border: 1px solid var(--color-border-strong);
        border-radius: var(--radius-sm);
        background: var(--color-bg-surface);
        box-sizing: border-box;
        height: var(--catalog-control-height);
      }

      .header-actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
        justify-content: flex-end;
        align-items: center;
        padding-top: 0;
      }

      .search-field select {
        min-width: 0;
        padding: 0.6rem 0.7rem;
        border: 1px solid var(--color-border-strong);
        border-radius: var(--radius-sm);
        background: var(--color-bg-surface);
      }

      .search-actions {
        display: flex;
        gap: 0.4rem;
        flex-wrap: wrap;
        justify-content: flex-end;
        align-self: end;
        align-items: stretch;
      }

      .ui-button[disabled] {
        opacity: 0.55;
        cursor: not-allowed;
      }

      .actions {
        display: flex;
        gap: 0.28rem;
        align-items: center;
        flex-wrap: nowrap;
        justify-content: flex-start;
        white-space: nowrap;
        min-width: 0;
      }

      .header-actions .ui-button,
      .search-actions .ui-button,
      .actions .ui-button {
        min-height: 1.65rem;
        padding-inline: 0.58rem;
      }

      .actions .ui-button {
        box-sizing: border-box;
        min-height: 1.65rem;
        padding-block: 0.22rem;
        padding-inline: 0.58rem;
        display: inline-flex;
        align-items: center;
      }

      .search-actions .ui-button {
        box-sizing: border-box;
        height: var(--catalog-control-height);
        min-height: var(--catalog-control-height);
        padding-block: 0;
        display: inline-flex;
        align-items: center;
      }

      .catalog-table tbody td {
        padding: 0.36rem var(--space-2);
      }

      .catalog-table thead th {
        font-size: 0.9rem;
        padding-top: 0.48rem;
        padding-bottom: 0.48rem;
        white-space: nowrap;
      }

      .actions .delete-product {
        margin-inline-start: .35rem;
        color: var(--color-danger-text,#b42318);
        min-width: 2rem;
        justify-content: center;
      }
      .action-deactivate {
        opacity: 0.88;
      }

      .online-status-badge {
        display: inline-flex;
        align-items: center;
        max-width: 100%;
        min-height: 1.45rem;
        padding: 0.18rem 0.48rem;
        border: 1px solid var(--color-border-default);
        border-radius: 999px;
        background: var(--color-bg-soft);
        color: var(--color-text-secondary);
        font-size: 0.76rem;
        font-weight: 800;
        line-height: 1.1;
        white-space: nowrap;
      }

      .online-status-badge--draft,
      .online-status-badge--review {
        border-color: rgba(245, 158, 11, 0.45);
        background: rgba(245, 158, 11, 0.1);
        color: var(--color-warning-text, #92400e);
      }

      .online-status-badge--published {
        border-color: rgba(22, 163, 74, 0.45);
        background: rgba(22, 163, 74, 0.1);
        color: var(--color-success-text, #166534);
      }

      .online-status-badge--unpublished,
      .online-status-badge--empty,
      .online-status-badge--loading {
        color: var(--color-text-secondary);
      }

      .online-status-badge--blocked,
      .online-status-badge--error {
        border-color: rgba(220, 38, 38, 0.35);
        background: rgba(220, 38, 38, 0.08);
        color: var(--color-danger-text, #991b1b);
      }

      .cell-id,
      .cell-code {
        white-space: nowrap;
      }

      .cell-name {
        white-space: nowrap;
        min-width: 0;
      }

      .cell-right {
        text-align: right;
        white-space: nowrap;
      }

      .catalog-table {
        width: 100%;
        min-width: 1220px;
        table-layout: fixed;
        margin-top: 1rem;
      }

      .catalog-table th,
      .catalog-table td {
        vertical-align: middle;
      }

      .col-sku {
        width: 8%;
      }

      .col-barcode {
        width: 10%;
      }

      .col-name {
        width: 27%;
      }

      .col-category {
        width: 8%;
      }

      .col-unit {
        width: 6%;
      }

      .col-price {
        width: 9%;
      }

      .col-state {
        width: 6%;
      }

      .col-ecommerce {
        width: 12%;
      }

      .col-actions {
        width: 14%;
      }

      .catalog-table td.actions {
        overflow: visible;
      }

      .table-scroll {
        overflow-x: auto;
        overflow-y: hidden;
      }

      .pagination {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: var(--space-2);
        flex-wrap: wrap;
        margin-top: 0.35rem;
      }

      .pagination-copy {
        margin: 0;
      }

      .pagination-actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
        align-items: center;
      }

      .page-jump {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.22rem 0.45rem;
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-soft);
      }

      .page-jump__label {
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
        font-weight: 700;
        white-space: nowrap;
      }

      .page-jump__input {
        width: 4.5rem;
        min-width: 4.5rem;
        padding: 0.35rem 0.45rem;
        border: 1px solid var(--color-border-strong);
        border-radius: var(--radius-sm);
        background: var(--color-bg-surface);
        color: var(--color-text-primary);
      }

      .page-jump__button {
        min-height: 1.8rem;
        padding-block: 0.33rem;
        padding-inline: 0.7rem;
      }

      @media (max-width: 980px) {
        .catalog-page {
          padding: var(--space-4);
        }

        .search-panel {
          gap: var(--space-3);
        }

        .search-panel__primary,
        .search-panel__secondary {
          grid-template-columns: 1fr;
        }

        .search-actions {
          justify-content: flex-start;
        }

        .pagination {
          flex-direction: column;
          align-items: flex-start;
        }

        .page-jump {
          width: 100%;
          justify-content: space-between;
          flex-wrap: wrap;
        }

        .page-jump__input {
          width: 5rem;
          min-width: 5rem;
        }
      }
    `,
    ]
})
export class ProductsPageComponent implements OnInit, DoCheck, OnDestroy {
  readonly searchForm = this.formBuilder.nonNullable.group({
    q: "",
    categoryId: "",
    active: "",
    barcodeStatus: "",
  });

  categories: Category[] = [];
  products: Product[] = [];
  page = 0;
  readonly pageSize = 10;
  totalPages = 1;
  totalElements = 0;
  loading = false;
  loadingOnlineStatuses = false;
  errorMessage = "";
  isAdmin = false;
  pageJumpValue = "";
  reviewOnlineProfileProductId: number | null = null;

  private readonly categoriesById = new Map<number, Category>();
  private readonly unitsById = new Map<number, Unit>();
  private readonly onlineProfileStatusesByProductId = new Map<number, EcommerceAdminOnlineProfileStatusResponse>();
  canView = false;
  dirtySearch = false;
  statusMessage = "";
  referenceMessage = "";
  listFailed = false;
  private canViewOnline = false;
  @ViewChild("viewHeading", { static: true }) private viewHeading?: ElementRef<HTMLHeadingElement>;
  private destroyed = false;
  private readonly owner = new CatalogReadOwner(this.authService, () => this.retireRows());
  private listRead = new Subscription();
  private action: CatalogAction | null = null;
  actionNotice = "";
  actionError = "";

  readonly removal = sensitiveAction("product");
  deletion: { row: Product; info: DeletionReview } | null = null;
  private reviewing: Product | null = null;
  get ordinaryActionPending(): boolean { return this.action !== null; }
  get actionPending(): boolean { return this.ordinaryActionPending || !!this.reviewing || !!this.deletion; }

  reviewDeletion(row: Product): void {
    if (!this.isAdmin || this.actionPending || this.loading || !this.owner.current() || this.removal.pending()
        || this.removal.waiting() || !this.products.includes(row)) return;
    this.reviewing = row;
    this.removal.error.set("");
    this.actionError = "";
    this.actionNotice = "Comprobando si el producto puede eliminarse…";
    this.owner.read(context => this.productService.deletionEligibility(row.id, context), info => {
      if (this.reviewing !== row) return;
      this.reviewing = null;
      this.actionNotice = "";
      if (!this.products.includes(row) || info.id !== row.id || info.name !== row.name || info.sku !== row.sku
          || info.active !== row.active || !Array.isArray(info.reasons) || info.eligible !== !info.reasons.length
          || !/^[0-9a-f]{64}$/.test(info.revision)) {
        this.actionError = "El producto cambió. Actualiza su información antes de continuar.";
      } else this.deletion = { row, info };
      this.changeDetector.markForCheck();
    }, () => {
      if (this.reviewing !== row) return;
      this.reviewing = null;
      this.actionNotice = "";
      this.actionError = "No pudimos comprobar si el producto puede eliminarse. Inténtalo más tarde.";
      this.changeDetector.markForCheck();
    }, this.listRead);
  }

  blockReason(reasons: string[]): string {
    const labels: Record<string, string> = {
      SALES: "ventas", PURCHASES: "compras", RECEIPTS: "recepciones", QUOTES: "cotizaciones",
      MOVEMENTS: "movimientos de inventario", TRANSFERS: "transferencias", DOCUMENTS: "comprobantes",
      STOCK: "registros de existencias", ONLINE_PROFILE: "perfil en línea", DURABLE_OPERATION: "operaciones registradas",
      INTEGRATION: "integraciones sin verificar",
    };
    const productReasons = reasons.filter(reason => reason !== "INCOMPLETE_HISTORY");
    return productReasons.length
      ? "Se debe conservar el producto por " + productReasons.map(key => labels[key] ?? "dependencias sin verificar").join(", ") + "."
      : "";
  }

  dismissDeletion() { this.deletion = null; this.removal.error.set(""); }

  confirmDeletion(password: string) {
    const d = this.deletion;
    if (!d || !this.owner.current() || !this.isAdmin || !this.products.includes(d.row) || this.loading) return;
    if (!d.info.eligible) {
      this.dismissDeletion();
      if (d.info.active) void this.deactivate(d.row);
      return;
    }
    const id = this.removal.begin("PRODUCT_DELETED", String(d.info.id));
    if (!id) return;
    this.productService.permanentDelete(d.info.id,d.info.revision,id,password,this.removal.context())
      .pipe(timeout(ACTION_TIMEOUT_MS), take(1)).subscribe({
        next: result => {
          if (!this.removal.current()) return;
          if (result?.actionId !== id || result.productId !== d.info.id) {
            this.removal.failed(null);
            this.deletion = null;
          } else {
            this.removal.finish();
            this.removed();
          }
          this.changeDetector.markForCheck();
        },
        error: error => {
          if (!this.removal.current()) return;
          this.removal.failed(error);
          if (error.status !== 422 && error.status !== 429) {
            this.deletion = null;
            this.actionError = error.status === 412 ? "El producto cambió. Actualiza su información antes de continuar."
              : error.error?.code === "PRODUCT_HAS_DEPENDENCIES" ? "El producto tiene dependencias que deben conservarse."
              : this.removal.error();
          }
          this.changeDetector.markForCheck();
        },
      });
  }

  async verifyRemoval() {
    const receipt = await this.removal.verify();
    if (!this.removal.current()) return;
    if (receipt) this.removed();
    else this.actionError = this.removal.error();
    this.changeDetector.markForCheck();
  }

  private readonly injector = inject(Injector);

  private removed() {
    this.deletion = null;
    this.actionError = "";
    this.actionNotice = "Producto eliminado correctamente.";
    if (this.products.length === 1 && this.page > 0) this.page--;
    this.loadProducts();
    afterNextRender(() => {
      if (this.removal.current()) this.viewHeading?.nativeElement.focus();
    }, { injector: this.injector });
  }
  get actionUncertain(): boolean { return this.action?.phase === "uncertain" || this.action?.phase === "conflict"; }
  get checkingOutcome(): boolean { return this.action?.check !== undefined; }

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly categoryService: CategoryService,
    private readonly productService: ProductService,
    private readonly authService: AuthService,
    private readonly confirmDialog: ConfirmDialogService,
    private readonly unitService: UnitService,
    private readonly ecommerceAdminService: EcommerceAdminService,
    private readonly router: Router,
  ) {}

  ngOnInit(): void {
    this.statusMessage = "Validando permisos…";
    if (!this.owner.open()) return;
    this.owner.read(context => this.authService.me(context), user => {
      const roles = user.roles;
      if (!roles.some(role => ["ADMIN", "SUPERVISOR", "ALMACENERO"].includes(role))) {
        this.owner.retire();
        this.statusMessage = "No tienes permisos para consultar Catálogo.";
        this.changeDetector.markForCheck();
        return;
      }
      this.isAdmin = roles.includes("ADMIN");
      this.canViewOnline = this.isAdmin || roles.includes("SUPERVISOR");
      if (this.isAdmin) {
        this.verifiedActor = user.id;
        const stored = this.review.find(user.id);
        const context = this.owner.contextForCurrent();
        if (stored && context) {
          const intent = Object.freeze({
            ...stored, id: stored.row.id, list: this.listRead, context, onlineStatus: undefined,
          });
          this.markActionUncertain({ intent, phase: 'uncertain' });
        }
      }
      this.loadReferenceData();
    }, () => {
      this.statusMessage = "";
      this.errorMessage = "No se pudo validar permisos del usuario.";
      this.changeDetector.markForCheck();
    });
  }

  ngDoCheck(): void { this.owner.current(); }
  @HostListener("window:storage", ["$event"])
  @HostListener("window:focus")
  checkSession(event?: StorageEvent): void { this.owner.storage(event); }
  ngOnDestroy(): void {
    this.destroyed = true;
    this.owner.retire();
  }

  private invalidateList(): void {
    this.reviewing = null;
    this.deletion = null;
    this.listRead.unsubscribe();
    const action = this.action;
    if (action?.phase === "sent") {
      this.actionNotice = "Hay una acción de catálogo pendiente de verificación.";
    } else if (action && this.actionUncertain) {
      action.check?.unsubscribe();
      action.check = undefined;
    } else if (action) {
      this.releaseAction(action, true);
      this.actionNotice = "La acción ya no corresponde al listado. Selecciona el producto actual.";
    }
    this.products = [];
    this.totalElements = 0;
    this.totalPages = 1;
    this.loading = false;
    this.loadingOnlineStatuses = false;
    this.listFailed = false;
    this.onlineProfileStatusesByProductId.clear();
    this.reviewOnlineProfileProductId = null;
    this.errorMessage = "";
  }

  private retireRows(): void {
    const heading = this.viewHeading?.nativeElement;
    const restoreFocus = !this.destroyed && heading?.closest("section")?.contains(heading.ownerDocument.activeElement);
    if (this.action) {
      if (this.action.phase === "sent" || this.actionUncertain) this.retainReview(this.action);
      this.releaseAction(this.action, !this.destroyed);
    }
    this.verifiedActor = null;
    this.actionNotice = "";
    this.actionError = "";
    this.invalidateList();
    this.canView = false;
    this.isAdmin = false;
    this.canViewOnline = false;
    this.dirtySearch = false;
    this.referenceMessage = "";
    this.categories = [];
    this.categoriesById.clear();
    this.unitsById.clear();
    this.page = 0;
    this.pageJumpValue = "";
    this.searchForm.reset(undefined, { emitEvent: false });
    this.statusMessage = "La sesión cambió. Vuelve a abrir Catálogo.";
    if (restoreFocus) heading?.focus();
    this.changeDetector.markForCheck();
  }

  onSearch(): void {
    this.page = 0;
    this.loadProducts();
  }

  applySelectFilters(): void {
    this.page = 0;
    this.loadProducts();
  }

  clearSearch(): void {
    this.searchForm.reset({
      q: "",
      categoryId: "",
      active: "",
      barcodeStatus: "",
    }, { emitEvent: false });
    this.page = 0;
    this.pageJumpValue = "";
    this.loadProducts();
  }

  previousPage(): void {
    if (this.page === 0) {
      return;
    }

    this.page -= 1;
    this.pageJumpValue = String(this.page + 1);
    this.loadProducts();
  }

  nextPage(): void {
    if (this.page + 1 >= this.totalPages) {
      return;
    }

    this.page += 1;
    this.pageJumpValue = String(this.page + 1);
    this.loadProducts();
  }

  onPageJumpInput(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    if (!input) {
      return;
    }

    const sanitized = input.value.replace(/\D+/g, "");
    if (input.value !== sanitized) {
      input.value = sanitized;
    }

    this.pageJumpValue = sanitized;
  }

  onPageJumpKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter") {
      event.preventDefault();
      this.goToPageJump();
      return;
    }

    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      ["Backspace", "Delete", "Tab", "Escape", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
    ) {
      return;
    }

    if (/^[0-9]$/.test(event.key)) {
      return;
    }

    event.preventDefault();
  }

  isPageJumpValid(): boolean {
    if (this.totalPages <= 1) {
      return false;
    }

    const value = Number(this.pageJumpValue);
    return Number.isInteger(value) && value >= 1 && value <= this.totalPages;
  }

  goToPageJump(): void {
    if (!this.isPageJumpValid()) {
      return;
    }

    const targetPage = Number(this.pageJumpValue) - 1;
    if (targetPage === this.page) {
      return;
    }

    this.page = targetPage;
    this.loadProducts();
  }

  async deactivate(product: Product): Promise<void> {
    const action = this.prepareAction("deactivate", product);
    if (!action) return;
    if (this.confirmDialog.currentState || !this.intentCurrent(action)) {
      this.releaseAction(action);
      return;
    }

    action.phase = "confirming";
    const confirmation = this.confirmDialog.confirm({
      title: "Desactivar producto",
      description: "El producto se marcará como inactivo. Podrás conservar su historial, pero dejará de estar disponible para nuevas operaciones donde aplique.",
      highlightText: product.name,
      confirmText: "Desactivar producto",
      cancelText: "Cancelar",
      variant: "warning",
    });
    action.dialog = this.confirmDialog.currentState ?? undefined;
    if (!this.intentCurrent(action)) {
      if (this.action === action) this.releaseAction(action, true);
      else this.closeOwnedDialog(action, true);
      return;
    }

    const accepted = await confirmation;
    if (!accepted || !this.intentCurrent(action)) {
      this.releaseAction(action);
      return;
    }
    action.dialog = undefined;
    this.revalidateAdmin(action);
  }

  createOnlineProfile(product: Product): void {
    const action = this.prepareAction("create-profile", product);
    if (action) this.revalidateAdmin(action);
  }

  private prepareAction(kind: CatalogActionKind, row: Product): CatalogAction | null {
    if (!this.owner.current() || !this.isAdmin || !this.canView || this.actionPending || this.loading || this.listRead.closed
        || !this.products.includes(row)) return null;
    const onlineStatus = this.onlineProfileStatusesByProductId.get(row.id);
    if (kind === "deactivate" ? !row.active : !onlineStatus || onlineStatus.hasOnlineProfile) return null;

    const context = this.owner.contextForCurrent();
    if (!context) return null;
    const intent = Object.freeze({ kind, id: row.id, row, onlineStatus, list: this.listRead, context });
    this.actionNotice = "";
    this.actionError = "";
    this.reviewOnlineProfileProductId = null;
    const action: CatalogAction = { intent, phase: "prepared" };
    this.action = action;
    return action;
  }

  private ownsAction(action: CatalogAction): boolean {
    return this.action === action && this.owner.current();
  }

  private intentCurrent(action: CatalogAction): boolean {
    if (!this.ownsAction(action) || !this.isAdmin) return false;
    const intent = action.intent;
    return this.listRead === intent.list && !intent.list.closed
      && this.products.includes(intent.row) && intent.row.id === intent.id
      && (intent.kind === "deactivate" ? intent.row.active
        : this.onlineProfileStatusesByProductId.get(intent.id) === intent.onlineStatus && !intent.onlineStatus?.hasOnlineProfile);
  }

  private revalidateAdmin(action: CatalogAction): void {
    if (!this.intentCurrent(action)) return;
    action.phase = "checking";
    const check = action.check = new Subscription();
    check.add(this.authService.me(action.intent.context).pipe(timeout(ACTION_TIMEOUT_MS), take(1)).subscribe({
      next: user => {
        if (!this.intentCurrent(action)) return;
        if (!user.roles.includes("ADMIN")) {
          this.releaseAction(action);
          this.isAdmin = false;
          if (user.roles.includes("SUPERVISOR")) {
            this.actionError = "Ya no tienes permisos para esta acción.";
          } else {
            // An ALMACENERO can reopen Catalog, but cannot keep the previous ecommerce data.
            this.owner.retire();
            this.statusMessage = "Tus permisos cambiaron. Vuelve a abrir Catálogo.";
          }
          return;
        }
        action.check = undefined;
        this.sendAction(action);
      },
      error: (error: unknown) => {
        if (!this.ownsAction(action)) return;
        if (error instanceof BoundAuthSessionError) this.owner.retire();
        else {
          this.releaseAction(action);
          this.actionError = this.actionRejection(error, "No se pudieron verificar los permisos. La acción no se envió.");
        }
      },
    }));
  }

  private sendAction(action: CatalogAction): void {
    if (!this.intentCurrent(action)) return;
    action.phase = "sent";
    const { kind, id, context } = action.intent;
    const request: Observable<unknown> = kind === "deactivate"
      ? this.productService.deactivate(id, context)
      : this.ecommerceAdminService.createOnlineProfile(id, context);
    // El timeout acota la espera local. Una solicitud ya enviada puede completarse en el servidor.
    request.pipe(timeout(ACTION_TIMEOUT_MS), take(1)).subscribe({
      next: () => {
        if (!this.ownsAction(action)) return;
        if (!this.intentCurrent(action)) {
          this.markActionUncertain(action);
          return;
        }
        this.releaseAction(action);
        if (kind === "deactivate") {
          this.actionNotice = "Producto desactivado correctamente.";
          this.focusBeforeReload();
          this.loadProducts();
        } else {
          void this.router.navigate(["/ecommerce-admin/perfiles", id]);
        }
      },
      error: (error: unknown) => this.handleActionError(action, error),
    });
  }

  private handleActionError(action: CatalogAction, error: unknown): void {
    if (!this.ownsAction(action)) return;
    if (error instanceof BoundAuthSessionError) {
      this.owner.retire();
      return;
    }
    if (!this.intentCurrent(action) || !(error instanceof HttpErrorResponse)) {
      this.markActionUncertain(action);
      return;
    }
    if (error.status === 409 && action.intent.kind === "create-profile") {
      action.phase = "conflict";
      this.actionError = "Se recibió un conflicto al crear el perfil. Verifica si ya existe.";
      this.changeDetector.markForCheck();
      return;
    }
    if (error.status === 401 || error.status === 403 || (action.intent.kind === "deactivate" && error.status === 404)) {
      this.releaseAction(action);
      this.actionError = this.actionRejection(error, "El producto ya no está disponible. Actualiza el listado.");
      return;
    }
    // El POST persiste el borrador antes de construir el DTO. Un error del DTO puede llegar después de guardar.
    this.markActionUncertain(action);
  }

  verifyActionOutcome(): void {
    const action = this.action;
    if (!action || !this.actionUncertain || action.check || !this.ownsAction(action) || !this.isAdmin) return;
    const { kind, id, context } = action.intent;
    const check = action.check = new Subscription();
    const current = kind === "deactivate"
      ? this.productService.getById(id, context).pipe(map(product => product.id === id && !product.active))
      : this.ecommerceAdminService.listOnlineProfileStatuses([id], context).pipe(
        map(statuses => statuses.some(status => status.productId === id && status.hasOnlineProfile)),
      );
    const finish = (found: boolean) => {
      if (!this.ownsAction(action) || action.check !== check || check.closed) return;
      action.check = undefined;
      if (!found) {
        this.actionError = UNCERTAIN_ACTION;
        this.changeDetector.markForCheck();
        return;
      }
      const heading = this.viewHeading?.nativeElement;
      if (heading?.ownerDocument.activeElement?.matches("[data-verify-catalog-action]")) heading.focus();
      this.releaseAction(action);
      if (this.verifiedActor) this.review.resolve(this.verifiedActor);
      this.actionError = "";
      this.actionNotice = kind === "deactivate"
        ? "El producto figura inactivo." : "El perfil online existe.";
      this.focusBeforeReload();
      this.loadProducts();
      if (kind === "create-profile" && this.owner.current()) this.reviewOnlineProfileProductId = id;
    };
    check.add(current.pipe(timeout(ACTION_TIMEOUT_MS), take(1)).subscribe({
      next: finish,
      error: error => {
        if (error instanceof BoundAuthSessionError && this.ownsAction(action)) this.owner.retire();
        else finish(false);
      },
    }));
  }

  private focusBeforeReload(): void {
    const heading = this.viewHeading?.nativeElement;
    const focus = heading?.ownerDocument.activeElement;
    const disappearing = focus?.closest(".ui-table-wrapper, .pagination");
    if (disappearing && heading?.closest("section")?.contains(disappearing)) heading?.focus();
  }

  private markActionUncertain(action: CatalogAction): void {
    this.retainReview(action);
    action.phase = "uncertain";
    this.action = action;
    this.actionNotice = "";
    this.actionError = UNCERTAIN_ACTION;
    this.changeDetector.markForCheck();
  }

  private readonly review = inject(CatalogActionReviewService);
  private verifiedActor: string | null = null;

  private retainReview(action: CatalogAction): void {
    if (this.verifiedActor) this.review.retain(this.verifiedActor, action.intent);
  }

  private releaseAction(action: CatalogAction, moveFocus = false): void {
    if (this.action !== action) return;
    this.action = null;
    action.check?.unsubscribe();
    this.closeOwnedDialog(action, moveFocus);
    this.changeDetector.markForCheck();
  }

  private closeOwnedDialog(action: CatalogAction, moveFocus: boolean): void {
    if (!action.dialog || this.confirmDialog.currentState !== action.dialog) return;
    const heading = this.viewHeading?.nativeElement;
    const focusWasInDialog = heading?.ownerDocument.activeElement?.closest("app-confirm-dialog");
    this.confirmDialog.cancel();
    if (moveFocus && focusWasInDialog) {
      queueMicrotask(() => {
        if (!this.destroyed && !this.confirmDialog.currentState) heading?.focus();
      });
    }
  }

  private actionRejection(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 401) return "La sesión expiró. Inicia sesión y vuelve a abrir Catálogo.";
      if (error.status === 403) return "No tienes permisos para esta acción.";
    }
    return fallback;
  }

  hasOnlineProfile(productId: number): boolean {
    return Boolean(this.onlineProfileStatusesByProductId.get(productId)?.hasOnlineProfile);
  }

  canCreateOnlineProfile(productId: number): boolean {
    const status = this.onlineProfileStatusesByProductId.get(productId);
    return this.isAdmin && Boolean(status) && !status?.hasOnlineProfile;
  }

  onlineProfileBadgeLabel(productId: number): string {
    const status = this.onlineProfileStatusesByProductId.get(productId);
    if (!status) {
      return this.loadingOnlineStatuses ? "Cargando ecommerce" : "Estado no disponible";
    }

    if (!status.hasOnlineProfile) {
      return "Sin perfil online";
    }

    return this.onlinePublicationStatusLabel(status.publicationStatus);
  }

  onlineProfileBadgeTitle(productId: number): string {
    const status = this.onlineProfileStatusesByProductId.get(productId);
    if (!status) {
      return "Estado ecommerce pendiente de cargar.";
    }

    if (!status.hasOnlineProfile) {
      return "Este producto aun no tiene perfil online.";
    }

    const profileName = status.profileName?.trim();
    const slug = status.slug?.trim();
    return [profileName || "Perfil online existente", slug ? `Slug: ${slug}` : null]
      .filter(Boolean)
      .join(" · ");
  }

  onlineProfileBadgeClass(productId: number): Record<string, boolean> {
    const status = this.onlineProfileStatusesByProductId.get(productId);
    if (!status) {
      return {
        "online-status-badge--loading": this.loadingOnlineStatuses,
        "online-status-badge--error": !this.loadingOnlineStatuses,
      };
    }

    if (!status.hasOnlineProfile) {
      return { "online-status-badge--empty": true };
    }

    return {
      "online-status-badge--draft": status.publicationStatus === "DRAFT" || status.publicationStatus === "INCOMPLETE",
      "online-status-badge--review": status.publicationStatus === "READY_FOR_REVIEW",
      "online-status-badge--published": status.publicationStatus === "PUBLISHED",
      "online-status-badge--unpublished": status.publicationStatus === "UNPUBLISHED",
      "online-status-badge--blocked": status.publicationStatus === "BLOCKED",
    };
  }

  barcodeLabel(barcode: string | null): string {
    const normalized = barcode?.trim();
    if (!normalized || normalized === "-") {
      return "Sin código";
    }

    return normalized;
  }

  categoryLabel(categoryId: number): string {
    return this.categoriesById.get(categoryId)?.name || `Categoría #${categoryId}`;
  }

  unitLabel(unitId: number): string {
    const unit = this.unitsById.get(unitId);
    if (!unit) {
      return `Unidad #${unitId}`;
    }

    return unit.code?.trim() || unit.name || `Unidad #${unitId}`;
  }

  private loadReferenceData(): void {
    this.statusMessage = "Cargando categorías y unidades…";
    this.changeDetector.markForCheck();
    const optionalReference = (error: unknown) => error instanceof BoundAuthSessionError
      ? throwError(() => error)
      : of(null);
    this.owner.read(context => forkJoin({
      categories: this.categoryService.list(undefined, context).pipe(catchError(optionalReference)),
      units: this.unitService.list(context).pipe(catchError(optionalReference)),
    }), ({ categories, units }) => {
      this.categories = categories ?? [];
      this.categories.forEach(category => this.categoriesById.set(category.id, category));
      units?.forEach(unit => this.unitsById.set(unit.id, unit));
      if (categories === null || units === null) {
        this.referenceMessage = "No se pudieron cargar todas las opciones de categorías y unidades.";
      }
      this.statusMessage = "";
      this.canView = true;
      this.owner.subscriptions.add(this.searchForm.controls.q.valueChanges.subscribe(() => {
        if (!this.owner.current()) return;
        this.invalidateList();
        this.dirtySearch = true;
        this.statusMessage = "Pulsa Buscar para aplicar el texto.";
      }));
      this.loadProducts();
    }, () => {
      this.statusMessage = "No se pudieron cargar las opciones.";
      this.changeDetector.markForCheck();
    });
  }

  private loadProducts(): void {
    if (!this.canView || !this.owner.current()) return;
    this.invalidateList();
    const read = new Subscription();
    this.listRead = read;
    this.owner.subscriptions.add(read);
    this.loading = true;
    this.dirtySearch = false;
    this.statusMessage = "";
    const page = this.page;
    const filters = Object.freeze(this.currentFilters());
    this.changeDetector.markForCheck();
    this.owner.read(context => this.productService.list(page, this.pageSize, filters, context), response => {
      this.loading = false;
      this.products = response.content;
      this.page = response.number;
      this.totalElements = response.totalElements;
      this.totalPages = Math.max(response.totalPages, 1);
      this.pageJumpValue = String(this.page + 1);
      if (this.canViewOnline) this.loadOnlineProfileStatuses(response.content, read);
      this.changeDetector.markForCheck();
    }, error => {
      this.loading = false;
      this.listFailed = true;
      this.errorMessage = toHttpErrorMessage(error, "No se pudo cargar productos.");
      this.changeDetector.markForCheck();
    }, read);
  }

  private currentFilters(): ProductListFilters {
    const value = this.searchForm.getRawValue();
    const categoryId = value.categoryId ? Number(value.categoryId) : undefined;

    return {
      q: value.q,
      categoryId: Number.isFinite(categoryId) ? categoryId : undefined,
      active: value.active === "" ? undefined : value.active === "true",
      barcodeStatus:
        value.barcodeStatus === "WITH_BARCODE" ||
        value.barcodeStatus === "WITHOUT_BARCODE"
          ? value.barcodeStatus
          : undefined,
    };
  }

  private loadOnlineProfileStatuses(products: Product[], read: Subscription): void {
    const productIds = products.map(product => product.id).filter(Number.isFinite);
    if (!productIds.length) return;
    this.loadingOnlineStatuses = true;
    this.owner.read(context => this.ecommerceAdminService.listOnlineProfileStatuses(productIds, context), statuses => {
      for (const status of statuses) {
        if (productIds.includes(status.productId)) this.onlineProfileStatusesByProductId.set(status.productId, status);
      }
      this.loadingOnlineStatuses = false;
      this.changeDetector.markForCheck();
    }, () => {
      this.loadingOnlineStatuses = false;
      this.changeDetector.markForCheck();
    }, read);
  }

  private onlinePublicationStatusLabel(status: OnlinePublicationStatus | null): string {
    switch (status) {
      case "DRAFT":
        return "Borrador ecommerce";
      case "INCOMPLETE":
        return "Pendiente ecommerce";
      case "READY_FOR_REVIEW":
        return "Listo para revisar";
      case "PUBLISHED":
        return "Publicado online";
      case "UNPUBLISHED":
        return "No publicado";
      case "BLOCKED":
        return "Revisar ecommerce";
      default:
        return "Perfil online";
    }
  }

}

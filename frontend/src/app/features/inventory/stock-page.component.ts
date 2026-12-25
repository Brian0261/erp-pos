import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, inject, Component, DoCheck, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { catchError, forkJoin, of, Subscription, throwError } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import { BoundAuthSessionError } from "../../core/auth/bound-auth-context";
import { CatalogReadOwner } from "../catalog/data/catalog-read-owner";
import { Product, ProductLookupResponse } from "../catalog/data/catalog.models";
import { ProductService } from "../catalog/data/product.service";
import { ProductAutocompleteComponent } from "../../shared/components/product-autocomplete/product-autocomplete.component";
import { toHttpErrorMessage } from "./data/http-error-message";
import { InventoryService } from "./data/inventory.service";
import { StockResponse, WarehouseResponse } from "./data/inventory.models";
import { WarehouseService } from "./data/warehouse.service";

type ProductCacheItem = Pick<
  Product,
  "id" | "name" | "sku" | "barcode" | "active"
>;

@Component({
    selector: "app-stock-page",
    imports: [CommonModule, ReactiveFormsModule, ProductAutocompleteComponent],
    template: `
    <section class="ui-card inventory-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Inventario InkToy</p>
          <h1 #viewHeading tabindex="-1" class="ui-page-title">Stock</h1>
          <p class="ui-page-description">
            Consulta existencias por producto y almacen, con foco en niveles
            criticos.
          </p>
        </div>
      </header>
      <div class="inventory-live" role="status" aria-atomic="true" data-status="inventory" [class.inventory-live-empty]="!statusMessage">
        @if (statusMessage) {
          <p class="ui-alert ui-alert--info">{{ statusMessage }}</p>
        }
      </div>
      <div role="alert" aria-atomic="true" [class.inventory-live-empty]="!errorMessage">
        @if (errorMessage) {
          <p class="ui-alert ui-alert--error">{{ errorMessage }}</p>
        }
      </div>
      <div role="status" aria-atomic="true" [class.inventory-live-empty]="!warehouseMessage">
        @if (warehouseMessage) {
          <p class="ui-alert ui-alert--info">{{ warehouseMessage }}</p>
        }
      </div>

      @if (canView) {
        <form
          [formGroup]="filtersForm"
          (ngSubmit)="applyFilters()"
          class="filters-grid"
        >
          <div class="filters-top">
            <div class="field-input field-input--product">
              <div class="field-label field-label--product">Producto</div>
              <app-product-autocomplete
                [placeholder]="'Buscar producto por nombre, SKU o código de barras'"
                [minChars]="2"
                [limit]="10"
                [activeOnly]="true"
                [compact]="true"
                [allowClear]="false"
                [showSelectedCard]="false"
                [filterMode]="true"
                [selectedProduct]="selectedProduct"
                [lookupContext]="lookupContext"
                (lookupSessionInvalidated)="retireSession()"
                [disabled]="loading"
                (productSelected)="selectProduct($event)"
                (cleared)="onProductCleared()"
                (queryChange)="onProductQueryChange($event)"
              ></app-product-autocomplete>
              @if (selectedProduct && selectedProductQuery !== selectedProductLabel) {
                <small>Producto seleccionado: {{ selectedProductLabel }}</small>
              }
            </div>

            <div class="filters-right">
              <div class="field-input field-input--warehouse">
                <div class="field-label field-label--warehouse">Almacen</div>
                <select formControlName="warehouseId">
                  <option [ngValue]="null">Todos</option>
                  @for (warehouse of warehouses; track warehouse.id) {
                    <option
                      [ngValue]="warehouse.id"
                    >
                      {{ warehouse.name }}
                    </option>
                  }
                </select>
              </div>

              <div class="filter-actions">
                <button
                  type="submit"
                  class="ui-button ui-button--primary"
                  [disabled]="loading"
                >
                  Buscar
                </button>
                <button
                  type="button"
                  class="ui-button ui-button--secondary"
                  (click)="clearFilters()"
                  [disabled]="loading"
                >
                  Limpiar
                </button>
              </div>
            </div>
          </div>

        </form>
      }

      @if (hasResult && stocks.length > 0) {
        <section class="stock-summary">
          <span class="ui-badge">{{ totalElements }} registros</span>
          @if (criticalCount > 0) {
            <span class="ui-badge ui-badge--danger"
              >{{ criticalCount }} criticos</span
            >
          }
          @if (lowCount > 0) {
            <span class="ui-badge ui-badge--warning"
              >{{ lowCount }} bajos</span
            >
          }
        </section>
      }

      @if (hasResult) {
        <div class="ui-table-wrapper">
          <table class="ui-table stock-table">
            <thead>
              <tr>
                <th class="col-product">Producto</th>
                <th class="col-warehouse">Almacen</th>
                <th class="col-quantity">Cantidad</th>
                <th class="col-level">Nivel</th>
                <th class="col-updated-at">Ultima actualizacion</th>
              </tr>
            </thead>
            <tbody>
              @for (stock of stocks; track stock.productId + ':' + stock.warehouseId) {
                <tr
                  [class.row-critical]="isCritical(stock)"
                  [class.row-low]="isLow(stock)"
                >
                  <td class="col-product">{{ resolveProductName(stock.productId) }}</td>
                  <td class="col-warehouse">{{ formatWarehouseLabel(stock) }}</td>
                  <td class="cell-qty col-quantity">{{ stock.quantity | number: "1.0-3" }}</td>
                  <td class="col-level">
                    <span
                      class="ui-badge"
                      [class.ui-badge--danger]="isCritical(stock)"
                      [class.ui-badge--warning]="isLow(stock)"
                      [class.ui-badge--success]="
                        !isCritical(stock) && !isLow(stock)
                      "
                    >
                      {{ stockLevelLabel(stock) }}
                    </span>
                  </td>
                  <td class="cell-date col-updated-at">
                    {{ stock.updatedAt | date: "dd/MM/yyyy HH:mm" }}
                  </td>
                </tr>
              }
              @if (stocks.length === 0) {
                <tr>
                  <td colspan="5" class="ui-table__empty">
                    <div class="ui-empty-state">
                      No hay stock para los filtros seleccionados.
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      @if (canView) {
        <footer class="pagination">
          @if (hasResult) {
            <p class="ui-muted pagination-copy">
              Pagina {{ page + 1 }} de {{ totalPages }} -
              {{ totalElements }} registros
            </p>
          }

          <div class="pagination-actions">
            <button
              type="button"
              class="ui-button ui-button--secondary"
              (click)="previousPage()"
              [disabled]="!hasResult || page === 0 || loading"
            >
              Anterior
            </button>
            <button
              type="button"
              class="ui-button ui-button--secondary"
              (click)="nextPage()"
              [disabled]="!hasResult || page + 1 >= totalPages || loading"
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
      .inventory-live-empty { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

      .inventory-page {
        padding: var(--space-5);
        display: grid;
        gap: var(--space-4);
      }

      .filters-grid {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-2);
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-soft);
        padding: var(--space-3);
      }

      .filters-top {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: var(--space-3);
        align-items: start;
      }

      .filters-right {
        display: grid;
        grid-template-columns: 260px max-content;
        grid-template-rows: auto auto;
        column-gap: var(--space-3);
        row-gap: var(--space-1);
        align-items: end;
        justify-content: start;
      }

      .field-label {
        font-size: var(--font-size-sm);
        font-weight: 700;
        color: var(--color-text-secondary);
        margin-bottom: var(--space-1);
      }

      .field-input {
        display: grid;
        gap: var(--space-1);
      }

      .field-input--product {
        min-width: 0;
        width: 100%;
      }

      .field-input--product app-product-autocomplete::ng-deep .product-autocomplete__label {
        display: none;
      }

      .field-input--warehouse {
        width: 260px;
        min-width: 260px;
        grid-column: 1;
        grid-row: 1 / span 2;
      }

      .field-input--warehouse .field-label {
        margin-bottom: var(--space-1);
      }

      select,
      input {
        padding: 0.6rem 0.7rem;
        border: 1px solid var(--color-border-strong);
        border-radius: var(--radius-sm);
        box-sizing: border-box;
        width: 100%;
        background: var(--color-bg-surface);
        color: var(--color-text-primary);
      }

      .autocomplete {
        position: relative;
        display: grid;
        gap: var(--space-2);
      }

      .autocomplete-shell {
        display: grid;
        gap: var(--space-2);
      }

      .autocomplete-panel {
        position: absolute;
        top: calc(100% + 0.35rem);
        left: 0;
        right: 0;
        z-index: 20;
        max-height: 18rem;
        overflow: auto;
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-surface);
        box-shadow: var(--shadow-md);
      }

      .autocomplete-state,
      .autocomplete-option {
        padding: var(--space-2) var(--space-3);
      }

      .autocomplete-state {
        margin: 0;
        color: var(--color-text-secondary);
      }

      .autocomplete-state--error {
        color: var(--color-danger);
      }

      .autocomplete-option {
        width: 100%;
        display: grid;
        gap: 0.15rem;
        border: 0;
        border-bottom: 1px solid var(--color-border-default);
        background: transparent;
        text-align: left;
        cursor: pointer;
      }

      .autocomplete-option:last-child {
        border-bottom: 0;
      }

      .autocomplete-option:hover,
      .autocomplete-option:focus-visible {
        background: var(--color-bg-soft);
      }

      .autocomplete-option strong {
        color: var(--color-text-primary);
        font-size: var(--font-size-sm);
      }

      .autocomplete-option span {
        font-size: var(--font-size-xs);
        color: var(--color-text-secondary);
      }

      .autocomplete-meta {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        flex-wrap: wrap;
        min-height: 2.25rem;
      }

      .autocomplete-meta--grid {
        padding-left: 0.1rem;
      }

      .autocomplete-selection {
        font-size: var(--font-size-xs);
        color: var(--color-text-secondary);
        overflow-wrap: anywhere;
      }

      .autocomplete-clear {
        padding: 0.4rem 0.65rem;
      }

      .ui-chip {
        white-space: nowrap;
      }

      .filter-actions {
        grid-column: 2;
        grid-row: 2;
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
        align-self: flex-end;
        justify-self: start;
        width: fit-content;
      }

      .filter-actions .ui-button {
        height: 2.75rem;
        box-sizing: border-box;
      }

      .stock-summary {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
      }

      .stock-table {
        min-width: 980px;
        table-layout: fixed;
        width: 100%;
      }

      .stock-table th,
      .stock-table td {
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .col-product,
      .col-warehouse,
      .col-quantity,
      .col-level,
      .col-updated-at {
        white-space: nowrap;
      }

      .col-product {
        width: 40%;
        max-width: 40%;
      }

      .col-warehouse {
        width: 20%;
        max-width: 20%;
      }

      .col-quantity {
        width: 10%;
        max-width: 10%;
      }

      .col-level {
        width: 12%;
        max-width: 12%;
      }

      .col-updated-at {
        width: 18%;
        max-width: 18%;
      }

      .cell-qty,
      .cell-date {
        white-space: nowrap;
      }

      .row-critical td {
        background: rgba(185, 28, 28, 0.04);
      }

      .row-low td {
        background: rgba(146, 64, 14, 0.04);
      }

      .pagination {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: var(--space-3);
        flex-wrap: wrap;
      }

      .pagination-copy {
        margin: 0;
      }

      .pagination-actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
      }

      .ui-button[disabled] {
        opacity: 0.55;
        cursor: not-allowed;
      }

      @media (max-width: 1000px) {
        .inventory-page {
          padding: var(--space-4);
        }

        .filters-grid {
          grid-template-columns: 1fr;
        }

        .filters-top {
          grid-template-columns: 1fr;
        }

        .filters-right {
          grid-template-columns: 1fr;
          grid-template-rows: auto auto auto;
          justify-content: stretch;
        }

        .field-input--warehouse {
          max-width: none;
          width: 100%;
          min-width: 0;
          grid-column: auto;
          grid-row: auto;
        }

        .filter-actions {
          width: 100%;
          grid-column: auto;
          grid-row: auto;
        }

        .filter-actions .ui-button {
          height: auto;
        }

        .pagination {
          flex-direction: column;
          align-items: flex-start;
        }
      }
    `,
    ]
})
  export class StockPageComponent implements OnInit, DoCheck, OnDestroy {
  readonly filtersForm = this.formBuilder.group({
    productId: [null as number | null],
    warehouseId: [null as number | null],
  });

  warehouses: WarehouseResponse[] = [];
  stocks: StockResponse[] = [];
  productCache = new Map<number, ProductCacheItem>();
  selectedProduct: ProductLookupResponse | null = null;
  selectedProductQuery = "";

  page = 0;
  readonly pageSize = 20;
  totalPages = 1;
  totalElements = 0;

  loading = false;
  canView = false;
  hasResult = false;
  statusMessage = "";
  warehouseMessage = "";
  errorMessage = "";

  @ViewChild("viewHeading", { static: true }) private heading?: ElementRef<HTMLHeadingElement>;
  private readonly owner = new CatalogReadOwner(this.authService, () => this.retireView());
  private queryRead = new Subscription();
  private destroyed = false;
  readonly lookupContext = () => this.canView ? this.owner.contextForCurrent() : null;

  @ViewChild(ProductAutocompleteComponent)
  private readonly productAutocomplete?: ProductAutocompleteComponent;

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(
    private readonly formBuilder: FormBuilder,
    private readonly authService: AuthService,
    private readonly productService: ProductService,
    private readonly warehouseService: WarehouseService,
    private readonly inventoryService: InventoryService,
  ) {}

  ngOnInit(): void {
    this.statusMessage = "Validando permisos…";
    if (!this.owner.open()) return;

    this.owner.read(context => this.authService.me(context), user => {
      if (!user.roles.some(role => ["ADMIN", "SUPERVISOR", "ALMACENERO", "CAJERO"].includes(role))) {
        this.owner.retire();
        this.statusMessage = "No tienes permisos para consultar Stock.";
        this.changeDetector.markForCheck();
        return;
      }
      this.loadWarehousesAndStock();
    }, () => {
      this.statusMessage = "";
      this.errorMessage = "No se pudieron validar los permisos de Stock.";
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

  retireSession(): void { this.owner.retire(); }

  private retireView(): void {
    const heading = this.heading?.nativeElement;
    const moveFocus = !this.destroyed && heading?.closest("section")?.contains(heading.ownerDocument.activeElement);
    this.canView = false;
    this.invalidateResults();
    this.warehouseMessage = "";
    this.warehouses = [];
    this.selectedProduct = null;
    this.selectedProductQuery = "";
    this.filtersForm.reset({ productId: null, warehouseId: null }, { emitEvent: false });
    this.page = 0;
    if (moveFocus) heading?.focus();
    if (!this.destroyed) this.productAutocomplete?.clear();
    this.statusMessage = "La sesión cambió. Vuelve a abrir Stock.";
    this.changeDetector.markForCheck();
  }

  applyFilters(): void {
    this.page = 0;
    this.loadStock();
  }

  clearFilters(): void {
    if (!this.canView || !this.owner.current()) return;
    this.filtersForm.reset({ productId: null, warehouseId: null }, { emitEvent: false });
    this.productAutocomplete?.clear();
    this.selectedProduct = null;
    this.selectedProductQuery = "";
    this.page = 0;
    this.loadStock();
  }

  get selectedProductId(): number | null {
    return this.filtersForm.getRawValue().productId;
  }

  get selectedProductLabel(): string {
    return this.selectedProduct
      ? `${this.selectedProduct.name} (SKU: ${this.selectedProduct.sku})`
      : "";
  }

  selectProduct(product: ProductLookupResponse): void {
    if (!this.canView || !this.owner.current()) return;
    this.filtersForm.patchValue({ productId: product.id });
    this.selectedProduct = product;
    this.selectedProductQuery = this.getProductLookupLabel(product);
    this.markDraft();
  }

  onProductCleared(): void {
    if (!this.canView || !this.owner.current() || this.selectedProduct === null) return;
    this.selectedProduct = null;
    this.filtersForm.patchValue({ productId: null });
    this.markDraft();
  }

  onProductQueryChange(query: string): void {
    if (this.canView && this.owner.current()) this.selectedProductQuery = query;
  }

  getProductLookupLabel(product: ProductLookupResponse): string {
    return `${product.name} (SKU: ${product.sku})`;
  }

  previousPage(): void {
    if (this.page === 0) {
      return;
    }

    this.page -= 1;
    this.loadStock();
  }

  nextPage(): void {
    if (this.page + 1 >= this.totalPages) {
      return;
    }

    this.page += 1;
    this.loadStock();
  }

  resolveProductName(productId: number): string {
    const product = this.productCache.get(productId);
    return product
      ? `${product.name} (SKU: ${product.sku})`
      : `Producto #${productId}`;
  }

  resolveWarehouseName(warehouseId: number): string {
    const warehouse = this.warehouses.find((item) => item.id === warehouseId);
    return warehouse
      ? warehouse.name
      : `Almacen #${warehouseId}`;
  }

  formatWarehouseLabel(stock: StockResponse): string {
    if (stock.warehouseName) {
      return stock.warehouseName;
    }

    if (stock.warehouseCode) {
      return stock.warehouseCode;
    }

    return this.resolveWarehouseName(stock.warehouseId);
  }

  get criticalCount(): number {
    return this.stocks.filter((stock) => Number(stock.quantity) <= 0).length;
  }

  get lowCount(): number {
    return this.stocks.filter(
      (stock) => Number(stock.quantity) > 0 && Number(stock.quantity) <= 5,
    ).length;
  }

  isCritical(stock: StockResponse): boolean {
    return Number(stock.quantity) <= 0;
  }

  isLow(stock: StockResponse): boolean {
    const quantity = Number(stock.quantity);
    return quantity > 0 && quantity <= 5;
  }

  stockLevelLabel(stock: StockResponse): string {
    if (this.isCritical(stock)) {
      return "Critico";
    }

    if (this.isLow(stock)) {
      return "Bajo";
    }

    return "Estable";
  }

  private invalidateResults(): void {
    this.queryRead.unsubscribe();
    this.stocks = [];
    this.productCache.clear();
    this.totalPages = 1;
    this.totalElements = 0;
    this.loading = false;
    this.hasResult = false;
    this.errorMessage = "";
  }

  private markDraft(): void {
    this.invalidateResults();
    this.statusMessage = "Pulsa Buscar para aplicar el producto seleccionado.";
  }

  private loadWarehousesAndStock(): void {
    this.statusMessage = "Cargando almacenes…";
    this.changeDetector.markForCheck();
    this.owner.read(context => this.warehouseService.list(true, context), warehouses => {
      this.warehouses = warehouses;
      this.enableFilters();
      this.loadStock();
    }, error => {
      this.enableFilters();
      this.statusMessage = "";
      this.warehouseMessage = toHttpErrorMessage(error, "No se pudieron cargar almacenes para filtros.");
      this.changeDetector.markForCheck();
    });
  }

  private enableFilters(): void {
    this.canView = true;
    this.owner.subscriptions.add(this.filtersForm.controls.warehouseId.valueChanges.subscribe(() => {
      this.page = 0;
      this.loadStock();
    }));
  }

  private loadStock(): void {
    if (!this.canView || !this.owner.current()) return;
    this.invalidateResults();
    const read = this.queryRead = new Subscription();
    this.owner.subscriptions.add(read);
    this.loading = true;
    this.statusMessage = "Cargando stock…";
    this.changeDetector.markForCheck();
    const value = this.filtersForm.getRawValue();
    const filters = { page: this.page, size: this.pageSize, productId: value.productId ?? undefined, warehouseId: value.warehouseId ?? undefined };
    const selected = this.selectedProduct;
    if (selected && selected.id === filters.productId) this.productCache.set(selected.id, selected);

    this.owner.read(context => this.inventoryService.listStocks(filters, context), response => {
      this.stocks = response.content;
      this.page = response.number;
      this.totalElements = response.totalElements;
      this.totalPages = Math.max(response.totalPages, 1);
      this.loadVisibleProductDetails(response.content, read);
    }, error => {
      this.loading = false;
      this.statusMessage = "";
      this.errorMessage = toHttpErrorMessage(error, "No se pudo consultar el stock.");
      this.changeDetector.markForCheck();
    }, read);
  }

  private loadVisibleProductDetails(stocks: StockResponse[], read: Subscription): void {
    const ids = [...new Set(stocks.map(stock => stock.productId))].filter(id => !this.productCache.has(id));
    const done = () => {
      this.loading = false;
      this.hasResult = true;
      this.statusMessage = "";
      this.changeDetector.markForCheck();
    };
    if (!ids.length) {
      done();
      return;
    }
    const fallback = (error: unknown) => error instanceof BoundAuthSessionError ? throwError(() => error) : of(null);
    this.owner.read(context => forkJoin(ids.map(id => this.productService.getById(id, context).pipe(catchError(fallback)))),
      products => {
        products.forEach((product, index) => {
          if (product?.id === ids[index]) this.productCache.set(product.id, product);
        });
        done();
      }, done, read);
  }
}

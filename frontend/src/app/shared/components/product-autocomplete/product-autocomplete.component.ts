import { HttpContext } from "@angular/common/http";
import { CommonModule } from "@angular/common";
import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostBinding,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  inject,
  ChangeDetectionStrategy
} from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { EMPTY, Subject, of } from "rxjs";
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  filter,
  finalize,
  map,
  startWith,
  switchMap,
  takeUntil,
  tap,
} from "rxjs/operators";

import { ProductLookupResponse } from "../../../features/catalog/data/catalog.models";
import { BoundAuthSessionError } from "../../../core/auth/bound-auth-context";
import { ProductService } from "../../../features/catalog/data/product.service";

let productAutocompleteUid = 0;

@Component({
    selector: "app-product-autocomplete",
    imports: [CommonModule, ReactiveFormsModule],
    template: `
    <div class="product-autocomplete" [class.product-autocomplete--compact]="compact">
      <label class="product-autocomplete__field">
        <span class="product-autocomplete__label">Producto</span>

        <div class="product-autocomplete__control">
          <input
            #inputEl
            type="text"
            [formControl]="queryControl"
            [placeholder]="placeholder"
            autocomplete="off"
            [disabled]="disabled"
            role="combobox"
            aria-autocomplete="list"
            [attr.aria-expanded]="panelVisible"
            [attr.aria-controls]="listboxId"
            [attr.aria-activedescendant]="activeOptionId"
            (focus)="onFocus()"
            (blur)="onBlur()"
            (keydown)="onKeydown($event)"
          />

          @if (allowClear && (queryControl.value.trim() || displaySelectedProduct)) {
            <button
              type="button"
              class="product-autocomplete__clear"
              (mousedown)="$event.preventDefault()"
              (click)="clear()"
              [disabled]="disabled"
            >
              Limpiar
            </button>
          }
        </div>
      </label>

      @if (showSelectedCard && displaySelectedProduct) {
        <div
          class="product-autocomplete__selected"
        >
          <div class="product-autocomplete__selected-copy">
            <span class="product-autocomplete__selected-label">Producto seleccionado</span>
            <strong>{{ displaySelectedProduct.name }}</strong>
            <span>SKU: {{ displaySelectedProduct.sku }}</span>
            @if (displaySelectedProduct.barcode) {
              <span>Código: {{ displaySelectedProduct.barcode }}</span>
            }
          </div>

          @if (allowClear) {
            <button
              type="button"
              class="product-autocomplete__selected-clear ui-button ui-button--secondary"
              (click)="clear()"
              [disabled]="disabled"
            >
              Limpiar selección
            </button>
          }
        </div>
      }

      @if (panelVisible) {
        <div
          class="product-autocomplete__panel"
          [id]="listboxId"
          role="listbox"
        >
          @if (loading) {
            <p class="product-autocomplete__state">Buscando...</p>
          }

          @if (!loading && errorMessage) {
            <p class="product-autocomplete__state product-autocomplete__state--error">
              {{ errorMessage }}
            </p>
          }

          @if (!loading && !errorMessage && queryControl.value.trim().length >= minChars && results.length === 0) {
            <p class="product-autocomplete__state">
              Sin resultados.
            </p>
          }

          @for (product of results; track product.id; let i = $index) {
            <button
              #optionEl
              type="button"
              class="product-autocomplete__option"
              role="option"
              [attr.id]="optionId(i)"
              [attr.aria-selected]="i === activeIndex"
              [class.product-autocomplete__option--active]="i === activeIndex"
              (mouseenter)="setActiveIndex(i)"
              (mousedown)="selectProduct(product, $event)"
            >
              <strong>{{ product.name }}</strong>
              <span>{{ productSubtitle(product) }}</span>
            </button>
          }
        </div>
      }
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [
        `
      .product-autocomplete {
        position: relative;
        display: grid;
        gap: var(--space-2);
        min-width: 0;
      }

      .product-autocomplete--compact {
        gap: var(--space-1);
      }

      .product-autocomplete__field {
        display: grid;
        gap: var(--space-1);
        align-content: start;
        min-width: 0;
      }

      .product-autocomplete__label {
        font-size: var(--font-size-sm);
        font-weight: 700;
        color: var(--color-text-secondary);
      }

      .product-autocomplete__control {
        display: flex;
        gap: var(--space-2);
        min-width: 0;
      }

      .product-autocomplete input {
        flex: 1 1 auto;
        min-width: 0;
        padding: 0.6rem 0.7rem;
        border: 1px solid var(--color-border-strong);
        border-radius: var(--radius-sm);
        background: var(--color-bg-surface);
        color: var(--color-text-primary);
        box-sizing: border-box;
      }

      .product-autocomplete__clear {
        flex: 0 0 auto;
      }

      .product-autocomplete__panel {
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

      .product-autocomplete__state,
      .product-autocomplete__option {
        padding: var(--space-2) var(--space-3);
      }

      .product-autocomplete__state {
        margin: 0;
        color: var(--color-text-secondary);
      }

      .product-autocomplete__state--error {
        color: var(--color-danger);
      }

      .product-autocomplete__option {
        width: 100%;
        display: grid;
        gap: 0.15rem;
        border: 0;
        border-bottom: 1px solid var(--color-border-default);
        background: transparent;
        text-align: left;
        cursor: pointer;
      }

      .product-autocomplete__option:last-child {
        border-bottom: 0;
      }

      .product-autocomplete__option:hover,
      .product-autocomplete__option--active {
        background: color-mix(in srgb, var(--color-brand-primary) 9%, var(--color-bg-surface));
        box-shadow: inset 3px 0 0 var(--color-brand-primary);
      }

      .product-autocomplete__option strong {
        color: var(--color-text-primary);
      }

      .product-autocomplete__option span {
        color: var(--color-text-secondary);
        font-size: var(--font-size-xs);
      }

      .product-autocomplete__selected {
        display: grid;
        gap: var(--space-2);
        padding: var(--space-3);
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-surface);
      }

      .product-autocomplete__selected-copy {
        display: grid;
        gap: 0.15rem;
      }

      .product-autocomplete__selected-label {
        color: var(--color-brand-primary);
        font-size: var(--font-size-xs);
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }

      .product-autocomplete__selected strong {
        color: var(--color-text-primary);
      }

      .product-autocomplete__selected span {
        color: var(--color-text-secondary);
        font-size: var(--font-size-sm);
      }

      .product-autocomplete__selected-clear {
        justify-self: start;
      }

      @media (max-width: 1000px) {
        .product-autocomplete__control {
          flex-direction: column;
        }

        .product-autocomplete__clear,
        .product-autocomplete__selected-clear {
          width: 100%;
        }
      }
    `,
    ]
})
export class ProductAutocompleteComponent implements OnChanges, OnInit, OnDestroy {
  private readonly destroy$ = new Subject<void>();
  private readonly resetLookup$ = new Subject<void>();
  private destroyed = false;
  private readonly uid = ++productAutocompleteUid;
  private internalSelectedProduct: ProductLookupResponse | null = null;
  private scrollFrame: number | null = null;
  private lookupQuery: string | null = null;
  private panelDismissed = false;
  private lastEmittedQuery = "";
  private _disabled = false;

  readonly queryControl = new FormControl("", { nonNullable: true });

  @Input() placeholder = "Buscar producto por nombre, SKU o codigo de barras";
  @Input() minChars = 2;
  @Input() limit = 10;
  @Input() activeOnly = true;
  @Input()
  set disabled(value: boolean) {
    this._disabled = value;
    this.syncDisabledState();
  }

  get disabled(): boolean {
    return this._disabled;
  }

  @Input() compact = false;
  @Input() allowClear = true;
  @Input() showSelectedCard = true;
  @Input() selectedProduct: ProductLookupResponse | null = null;
  @Input() syncSelectedToInput = false;
  @Input() filterMode = false;
  @Input() lookupContext?: () => HttpContext | null;

  @Output() lookupSessionInvalidated = new EventEmitter<void>();

  @Output() productSelected = new EventEmitter<ProductLookupResponse>();
  @Output() cleared = new EventEmitter<void>();
  @Output() queryChange = new EventEmitter<string>();
  @Output() focused = new EventEmitter<void>();
  @Output() blurred = new EventEmitter<void>();

  results: ProductLookupResponse[] = [];
  loading = false;
  errorMessage = "";
  panelOpen = false;
  activeIndex = -1;

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(private readonly productService: ProductService) {}

  @HostBinding("class.product-autocomplete-host")
  readonly hostClass = true;

  get displaySelectedProduct(): ProductLookupResponse | null {
    return this.selectedProduct ?? this.internalSelectedProduct;
  }

  get listboxId(): string {
    return `product-autocomplete-listbox-${this.uid}`;
  }

  get panelVisible(): boolean {
    return this.panelOpen && (this.lookupQuery === null ||
      this.lookupQuery === this.normalizeQuery(this.queryControl.value));
  }

  get activeOptionId(): string | null {
    return this.panelVisible && this.activeIndex >= 0 ? this.optionId(this.activeIndex) : null;
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes["selectedProduct"] && this.syncSelectedToInput) {
      const product = changes["selectedProduct"].currentValue as ProductLookupResponse | null;
      if (product) {
        this.resetLookup();
        this.queryControl.setValue(this.getProductLabel(product), { emitEvent: false });
        this.internalSelectedProduct = null;
      }
    }
  }

  ngOnInit(): void {
    this.syncDisabledState();
    this.watchQuery();
  }

  ngOnDestroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.destroy$.next();
    this.destroy$.complete();
    this.resetLookup$.complete();
    this.cancelScrollFrame();
  }

  clear(): void {
    if (this.destroyed) return;
    this.resetLookup();
    this.internalSelectedProduct = null;
    this.queryControl.setValue("", { emitEvent: false });
    this.lastEmittedQuery = "";
    this.cleared.emit();
    if (!this.destroyed) this.queryChange.emit("");
  }

  focusInput(): void {
    if (this.destroyed) return;
    const input = this.findInput();
    input?.focus();
  }

  onFocus(): void {
    if (this.destroyed) return;
    this.focused.emit();
    if (!this.destroyed) this.openPanelIfPossible();
  }

  onBlur(): void {
    if (this.destroyed) return;
    this.dismissPanel();
    this.blurred.emit();
  }

  onKeydown(event: KeyboardEvent): void {
    if (this.destroyed || this.disabled) {
      return;
    }

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        this.moveActiveIndex(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        this.moveActiveIndex(-1);
        break;
      case "Enter":
        if (this.panelVisible && this.results.length > 0) {
          event.preventDefault();
          const index = this.activeIndex >= 0 ? this.activeIndex : 0;
          this.selectProduct(this.results[index], event);
        }
        break;
      case "Escape":
        event.preventDefault();
        this.dismissPanel();
        this.activeIndex = -1;
        break;
    }
  }

  setActiveIndex(index: number): void {
    if (this.destroyed || !this.panelVisible || index < 0 || index >= this.results.length) {
      return;
    }

    this.activeIndex = index;
    this.scrollActiveOptionIntoView();
  }

  selectProduct(product: ProductLookupResponse, event?: Event): void {
    event?.preventDefault();
    if (this.destroyed || this.disabled || (event && !this.panelVisible)) return;
    this.resetLookup();
    this.internalSelectedProduct = product;
    this.queryControl.setValue(this.getProductLabel(product), { emitEvent: false });
    this.productSelected.emit(product);
    if (!this.destroyed) this.queryChange.emit(this.queryControl.value.trim());
  }

  productSubtitle(product: ProductLookupResponse): string {
    return `SKU: ${product.sku}${product.barcode ? ` · Código: ${product.barcode}` : ""}`;
  }

  optionId(index: number): string {
    return `${this.listboxId}-option-${index}`;
  }

  private watchQuery(): void {
    this.resetLookup$
      .pipe(
        startWith(undefined),
        // Reset also discards debounce and distinct state after a silent input change.
        switchMap(() => this.queryControl.valueChanges.pipe(
          tap(() => { this.panelDismissed = false; }),
          debounceTime(250),
          map((value) => this.normalizeQuery(value)),
          distinctUntilChanged((previous, next) =>
            previous === next && (!this.lookupContext || this.lookupQuery === next)),
          tap((query) => this.queryChange.emit(query)),
          tap((query) => this.handleSelectionMismatch(query)),
          switchMap((query) => this.lookup(query)),
        )),
        takeUntil(this.destroy$),
      )
      .subscribe((results) => {
        if ((this.lookupQuery?.length ?? 0) < this.minChars) return;
        this.results = results;
        this.activeIndex = results.length > 0 ? 0 : -1;
        this.changeDetector.markForCheck();
        this.scrollActiveOptionIntoView();
      });
  }

  private lookup(query: string) {
    this.cancelScrollFrame();
    this.lookupQuery = query;
    this.results = [];
    this.errorMessage = "";
    this.activeIndex = -1;
    this.changeDetector.markForCheck();
    if (query.length < this.minChars) {
      this.panelOpen = false;
      return EMPTY;
    }

    const owner = this.lookupContext;
    const context = owner?.();
    if (owner && !context) return EMPTY;

    this.loading = true;
    this.panelOpen = !this.panelDismissed;
    const request = context
      ? this.productService.lookup(query, this.activeOnly, this.limit, context)
      : this.productService.lookup(query, this.activeOnly, this.limit);
    const currentRequest = owner ? request.pipe(
      takeUntil(this.queryControl.valueChanges.pipe(
        filter(value => this.normalizeQuery(value) !== query),
        tap(() => {
          this.lookupQuery = null;
          this.dismissPanel();
        }),
      )),
      filter(() => owner() === context),
    ) : request;
    return currentRequest.pipe(
      catchError((error: unknown) => {
        if (owner && error instanceof BoundAuthSessionError) {
          this.lookupSessionInvalidated.emit();
          return EMPTY;
        }
        if (owner && owner() !== context) return EMPTY;
        this.errorMessage = "No se pudieron cargar sugerencias de producto.";
        return of([] as ProductLookupResponse[]);
      }),
      finalize(() => {
        this.loading = false;
        if (!this.destroyed) this.changeDetector.markForCheck();
      }),
    );
  }

  private resetLookup(): void {
    this.resetLookup$.next();
    this.lookupQuery = null;
    this.results = [];
    this.errorMessage = "";
    this.loading = false;
    this.activeIndex = -1;
    this.dismissPanel();
  }

  private dismissPanel(): void {
    this.panelOpen = false;
    this.panelDismissed = true;
    this.cancelScrollFrame();
  }

  private handleSelectionMismatch(query: string): void {
    if (this.filterMode) {
      return;
    }

    const label = this.displaySelectedProduct ? this.getProductLabel(this.displaySelectedProduct) : "";
    if (this.displaySelectedProduct && query !== label) {
      this.internalSelectedProduct = null;
      if (!this.syncSelectedToInput) {
        this.cleared.emit();
      }
    }
  }

  private moveActiveIndex(delta: number): void {
    if (!this.panelOpen) {
      this.openPanelIfPossible();
    }

    if (!this.panelVisible || this.results.length === 0) {
      return;
    }

    const nextIndex = this.activeIndex < 0 ? 0 : Math.max(0, Math.min(this.results.length - 1, this.activeIndex + delta));
    this.activeIndex = nextIndex;
    this.scrollActiveOptionIntoView();
  }

  private openPanelIfPossible(): void {
    const query = this.normalizeQuery(this.queryControl.value);
    if (query.length >= this.minChars && !this.disabled) {
      this.panelDismissed = false;
      this.panelOpen = true;
    }
  }

  private scrollActiveOptionIntoView(): void {
    this.cancelScrollFrame();
    if (this.destroyed || !this.activeOptionId) return;
    this.scrollFrame = requestAnimationFrame(this.scrollActiveOption);
  }

  private readonly scrollActiveOption = (): void => {
    this.scrollFrame = null;
    if (this.destroyed) return;
    const element = document.getElementById(this.activeOptionId ?? "");
    element?.scrollIntoView({ block: "nearest" });
  };

  private cancelScrollFrame(): void {
    if (this.scrollFrame === null) return;
    cancelAnimationFrame(this.scrollFrame);
    this.scrollFrame = null;
  }

  private getProductLabel(product: ProductLookupResponse): string {
    return `${product.name} (SKU: ${product.sku})`;
  }

  private normalizeQuery(value: string): string {
    return (value ?? "").replace(/\s+/g, " ").trim();
  }

  private syncDisabledState(): void {
    if (this.disabled) {
      this.queryControl.disable({ emitEvent: false });
      this.resetLookup();
      return;
    }

    this.queryControl.enable({ emitEvent: false });
  }

  private findInput(): HTMLInputElement | null {
    return document.querySelector<HTMLInputElement>(`#${this.listboxId}`)?.closest(".product-autocomplete")?.querySelector("input") ?? null;
  }
}

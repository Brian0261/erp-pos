import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, inject, Component } from "@angular/core";
import { RouterLink } from "@angular/router";

import {
  ProductImportConfirmResponse,
  ProductImportPreviewRow,
  ProductImportPreviewResponse,
} from "./data/catalog.models";
import { toHttpErrorMessage } from "./data/http-error-message";
import { ProductImportService } from "./data/product-import.service";

@Component({
    selector: "app-product-import-page",
    imports: [CommonModule, RouterLink],
    template: `
    <section class="ui-card import-page">
      <header class="ui-page-head">
        <div>
          <p class="ui-page-kicker">Catalogo InkToy</p>
          <h1 class="ui-page-title">Importar productos</h1>
          <p class="ui-page-description">
            Carga un archivo Excel, revisa la vista previa y confirma solo las
            filas validas.
          </p>
        </div>

        <a
          routerLink="/catalogo/productos"
          class="ui-button ui-button--secondary"
          >Volver a productos</a
        >
      </header>

      <section class="import-panel">
        <div class="import-actions">
          <button
            type="button"
            class="ui-button ui-button--secondary"
            (click)="downloadTemplate()"
            [disabled]="downloadingTemplate || previewLoading || confirmLoading"
          >
            {{ downloadingTemplate ? "Descargando..." : "Descargar plantilla" }}
          </button>

          <label class="file-picker">
            <span>Archivo .xlsx</span>
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              (change)="onFileSelected($event)"
              [disabled]="previewLoading || confirmLoading"
            />
          </label>

          <button
            type="button"
            class="ui-button ui-button--primary"
            (click)="validateFile()"
            [disabled]="!selectedFile || previewLoading || confirmLoading"
          >
            {{ previewLoading ? "Validando..." : "Validar archivo" }}
          </button>

          <button
            type="button"
            class="ui-button ui-button--primary"
            (click)="confirmImport()"
            [disabled]="!canConfirm()"
          >
            {{ confirmLoading ? "Importando..." : "Confirmar importación" }}
          </button>
        </div>

        @if (selectedFile) {
          <p class="ui-muted selected-file">
            Archivo seleccionado: {{ selectedFile.name }}
          </p>
        }
      </section>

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
      @if (downloadingTemplate) {
        <p class="ui-alert ui-alert--info">
          Preparando plantilla...
        </p>
      }

      @if (preview && previewBannerMessage) {
        <p
          class="ui-alert"
          [class.ui-alert--success]="previewBannerKind === 'success'"
          [class.ui-alert--warning]="previewBannerKind === 'warning'"
          [class.ui-alert--error]="previewBannerKind === 'error'"
        >
          {{ previewBannerMessage }}
        </p>
      }

      @if (preview) {
        <section class="summary-grid">
          <article class="summary-card">
            <span class="summary-label">Total filas</span>
            <strong>{{ preview.totalRows }}</strong>
          </article>
          <article class="summary-card summary-card--success">
            <span class="summary-label">Filas validas</span>
            <strong>{{ preview.validRows }}</strong>
          </article>
          <article class="summary-card summary-card--danger">
            <span class="summary-label">Filas con error</span>
            <strong>{{ preview.invalidRows }}</strong>
          </article>
        </section>
      }

      @if (preview && preview.invalidRows > 0) {
        <section class="ui-card error-summary">
          <div class="error-summary__head">
            <div>
              <h2 class="result-title">Resumen de errores</h2>
              <p class="ui-muted error-summary__hint">
                {{ errorSummaryHint }}
              </p>
            </div>

            <div class="error-summary__actions">
              <button
                type="button"
                class="ui-button ui-button--secondary"
                (click)="downloadErrorRowsCsv()"
                [disabled]="downloadingErrorCsv"
              >
                {{ downloadingErrorCsv ? "Preparando CSV..." : "Descargar filas con error" }}
              </button>

              <button
                type="button"
                class="ui-button ui-button--secondary"
                (click)="setPreviewFilter('error')"
              >
                Ver filas con error
              </button>
            </div>
          </div>

          <div class="error-summary__grid">
            @for (item of errorSummaryCards; track item.key) {
              <article
                class="error-summary__card"
                [class.error-summary__card--danger]="item.tone === 'danger'"
                [class.error-summary__card--warning]="item.tone === 'warning'"
              >
                <strong class="error-summary__card-title">{{ item.title }}</strong>
                <span class="error-summary__card-count">{{ item.countLabel }}</span>
                <p class="error-summary__card-detail">{{ item.detail }}</p>
              </article>
            }
          </div>

          @if (duplicateBarcodeGroups.length > 0) {
            <section class="error-summary__group">
              <h3 class="error-summary__subtitle">Códigos de barra duplicados</h3>
              <ul class="error-summary__list">
                @for (group of visibleDuplicateBarcodeGroups; track group.barcode) {
                  <li>
                    <strong>{{ group.barcode }}</strong>
                    <span> - {{ group.rowCount }} filas: {{ group.rowNumbers.join(', ') }}</span>
                  </li>
                }
              </ul>
              @if (duplicateBarcodeGroups.length > 10) {
                <p class="ui-muted error-summary__more">
                  y {{ duplicateBarcodeGroups.length - 10 }} más
                </p>
              }
            </section>
          }
        </section>
      }

      @if (confirmResult) {
        <section class="ui-card result-card">
          <h2 class="result-title">Resultado de importación</h2>
          <div class="result-grid">
            <p><strong>Total procesadas:</strong> {{ confirmResult.totalRows }}</p>
            <p><strong>Creados:</strong> {{ confirmResult.createdRows }}</p>
            <p><strong>Rechazados:</strong> {{ confirmResult.rejectedRows }}</p>
          </div>
        </section>
      }

      @if (preview) {
        <section class="preview-toolbar">
          <p class="ui-muted preview-counter preview-toolbar__counter">
            {{ previewCounterText }}
          </p>

          <div class="preview-filters" role="group" aria-label="Filtro de preview">
            <button
              type="button"
              class="ui-button ui-button--secondary filter-button"
              [class.filter-button--active]="previewFilter === 'all'"
              (click)="setPreviewFilter('all')"
            >
              Todas
            </button>
            <button
              type="button"
              class="ui-button ui-button--secondary filter-button"
              [class.filter-button--active]="previewFilter === 'valid'"
              (click)="setPreviewFilter('valid')"
            >
              Válidas
            </button>
            <button
              type="button"
              class="ui-button ui-button--secondary filter-button"
              [class.filter-button--active]="previewFilter === 'error'"
              (click)="setPreviewFilter('error')"
            >
              Con error
            </button>
          </div>

          @if (filteredPreviewRows.length > previewPageSize) {
            <div class="preview-pagination">
              <button
                type="button"
                class="ui-button ui-button--secondary"
                (click)="goToPreviousPreviewPage()"
                [disabled]="previewPage === 1 || previewLoading || confirmLoading"
              >
                Anterior
              </button>
              <button
                type="button"
                class="ui-button ui-button--secondary"
                (click)="goToNextPreviewPage()"
                [disabled]="previewPage === totalPreviewPages || previewLoading || confirmLoading"
              >
                Siguiente
              </button>
            </div>
          }

        </section>
      }

      @if (preview && visiblePreviewRows.length > 0) {
        <section class="ui-table-wrapper">
          <table class="ui-table import-table">
            <thead>
              <tr>
                <th>Fila</th>
                <th>SKU</th>
                <th>Codigo de barras</th>
                <th>Nombre</th>
                <th>Categoria</th>
                <th>Unidad</th>
                <th>Precio</th>
                <th>Estado</th>
                <th>Resultado</th>
              </tr>
            </thead>
            <tbody>
              @for (row of visiblePreviewRows; track trackPreviewRow($index, row)) {
                <tr>
                  <td>{{ row.rowNumber }}</td>
                  <td class="cell-code">{{ row.sku || "-" }}</td>
                  <td class="cell-code">{{ row.barcode || "Sin codigo" }}</td>
                  <td>{{ row.name || "-" }}</td>
                  <td>{{ row.category || "-" }}</td>
                  <td>{{ row.unit || "-" }}</td>
                  <td>{{ row.salePrice || "-" }}</td>
                  <td>{{ translateActive(row.active) }}</td>
                  <td>
                    <span
                      class="ui-badge"
                      [class.ui-badge--success]="row.valid"
                      [class.ui-badge--danger]="!row.valid"
                    >
                      {{ row.valid ? "Válida" : "Con error" }}
                    </span>
                    @if (row.errors.length > 0) {
                      <ul class="row-errors">
                        @for (error of row.errors; track $index) {
                          <li>{{ translateError(error) }}</li>
                        }
                      </ul>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </section>
      } @else {
        @if (preview) {
          <section class="ui-card empty-preview">
            <p class="ui-muted">{{ previewEmptyMessage }}</p>
          </section>
        }
      }

    </section>
`,
    styles: [
        `
      .import-page {
        padding: var(--space-5);
        display: grid;
        gap: var(--space-4);
      }

      .import-panel {
        display: grid;
        gap: var(--space-3);
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        padding: var(--space-3);
        background: var(--color-bg-soft);
      }

      .import-actions {
        display: flex;
        gap: var(--space-3);
        align-items: end;
        flex-wrap: wrap;
      }

      .file-picker {
        display: grid;
        gap: var(--space-1);
        min-width: 260px;
      }

      .file-picker span,
      .summary-label,
      .result-title {
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
        font-weight: 700;
      }

      .selected-file {
        margin: 0;
      }

      .summary-grid,
      .result-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: var(--space-3);
      }

      .summary-card,
      .result-card {
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        background: var(--color-bg-surface);
      }

      .summary-card {
        padding: var(--space-3);
        display: grid;
        gap: var(--space-1);
      }

      .summary-card strong {
        font-size: 1.35rem;
      }

      .preview-toolbar {
        display: grid;
        grid-template-columns: minmax(220px, 1fr) auto minmax(220px, 1fr);
        gap: var(--space-3);
        align-items: center;
      }

      .preview-toolbar__counter {
        min-width: 220px;
        white-space: nowrap;
      }

      .preview-filters {
        display: inline-flex;
        gap: var(--space-2);
        flex-wrap: wrap;
        justify-self: center;
      }

      .filter-button--active {
        background: var(--color-brand-primary);
        color: var(--color-text-inverse);
      }

      .preview-counter {
        margin: 0;
      }

      .preview-pagination {
        display: flex;
        gap: var(--space-2);
        justify-self: end;
      }

      .summary-card--success {
        border-color: color-mix(in srgb, var(--color-success-text) 30%, transparent);
      }

      .summary-card--danger {
        border-color: color-mix(in srgb, var(--color-danger-text) 30%, transparent);
      }

      .ui-alert--warning {
        border-color: color-mix(in srgb, var(--color-warning-text) 36%, transparent);
        background: var(--color-warning-bg);
        color: var(--color-warning-text);
      }

      .result-card {
        padding: var(--space-3);
        display: grid;
        gap: var(--space-2);
      }

      .result-title {
        margin: 0;
      }

      .result-grid p {
        margin: 0;
      }

      .error-summary {
        padding: var(--space-3);
        display: grid;
        gap: var(--space-3);
      }

      .error-summary__head {
        display: flex;
        justify-content: space-between;
        gap: var(--space-3);
        align-items: start;
        flex-wrap: wrap;
      }

      .error-summary__actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
        justify-content: flex-end;
      }

      .error-summary__hint {
        margin: 0;
      }

      .error-summary__grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
        gap: var(--space-2);
      }

      .error-summary__card {
        border: 1px solid var(--color-border-default);
        border-radius: var(--radius-md);
        padding: var(--space-2) var(--space-3);
        display: grid;
        gap: 0.2rem;
        background: var(--color-bg-soft);
      }

      .error-summary__card--danger {
        border-color: color-mix(in srgb, var(--color-danger-text) 30%, transparent);
      }

      .error-summary__card--warning {
        border-color: color-mix(in srgb, var(--color-warning-text) 28%, transparent);
      }

      .error-summary__card-title {
        font-size: 1rem;
      }

      .error-summary__card-count {
        color: var(--color-text-secondary);
        font-size: var(--font-size-sm);
        font-weight: 700;
      }

      .error-summary__card-detail {
        margin: 0;
        color: var(--color-text-secondary);
        font-size: var(--font-size-sm);
        line-height: 1.25;
      }

      .error-summary__subtitle {
        margin: 0;
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
      }

      .error-summary__group {
        display: grid;
        gap: var(--space-2);
      }

      .error-summary__list {
        margin: 0;
        padding-left: 1rem;
        display: grid;
        gap: 0.3rem;
      }

      .error-summary__more {
        margin: 0;
      }

      .empty-preview {
        padding: var(--space-4);
      }

      .import-table {
        min-width: 1180px;
      }

      .cell-code {
        white-space: nowrap;
      }

      .row-errors {
        margin: var(--space-2) 0 0;
        padding-left: 1rem;
        color: var(--color-danger);
        display: grid;
        gap: 0.2rem;
      }

      .ui-button[disabled] {
        opacity: 0.55;
        cursor: not-allowed;
      }

      @media (max-width: 980px) {
        .preview-toolbar {
          grid-template-columns: 1fr;
          justify-items: start;
        }

        .preview-toolbar__counter {
          min-width: 0;
          white-space: normal;
        }

        .preview-filters,
        .preview-pagination {
          justify-self: start;
        }

        .import-page {
          padding: var(--space-4);
        }

        .import-actions {
          align-items: stretch;
        }

        .file-picker {
          min-width: 0;
          width: 100%;
        }
      }
    `,
    ]
})
export class ProductImportPageComponent {
  readonly previewPageSize = 50;

  selectedFile: File | null = null;
  preview: ProductImportPreviewResponse | null = null;
  confirmResult: ProductImportConfirmResponse | null = null;
  downloadingTemplate = false;
  previewLoading = false;
  confirmLoading = false;
  previewPage = 1;
  previewFilter: "all" | "valid" | "error" = "all";
  downloadingErrorCsv = false;
  errorMessage = "";
  successMessage = "";

  get filteredPreviewRows(): ProductImportPreviewRow[] {
    if (!this.preview) {
      return [];
    }

    switch (this.previewFilter) {
      case "valid":
        return this.preview.rows.filter((row) => row.valid);
      case "error":
        return this.preview.rows.filter((row) => !row.valid);
      default:
        return this.preview.rows;
    }
  }

  get totalPreviewPages(): number {
    const totalRows = this.filteredPreviewRows.length;

    if (totalRows === 0) {
      return 1;
    }

    return Math.ceil(totalRows / this.previewPageSize);
  }

  get previewRangeStart(): number {
    if (this.filteredPreviewRows.length === 0) {
      return 0;
    }

    return (this.previewPage - 1) * this.previewPageSize + 1;
  }

  get previewRangeEnd(): number {
    const totalRows = this.filteredPreviewRows.length;

    if (totalRows === 0) {
      return 0;
    }

    return Math.min(this.previewPage * this.previewPageSize, totalRows);
  }

  get visiblePreviewRows(): ProductImportPreviewRow[] {
    if (!this.preview) {
      return [];
    }

    const start = (this.previewPage - 1) * this.previewPageSize;
    return this.filteredPreviewRows.slice(start, start + this.previewPageSize);
  }

  get previewFilterLabel(): string {
    switch (this.previewFilter) {
      case "valid":
        return "filas válidas";
      case "error":
        return "filas con error";
      default:
        return "filas";
    }
  }

  get previewCounterText(): string {
    const totalRows = this.filteredPreviewRows.length;
    if (totalRows === 0) {
      return `Mostrando 0 de 0 ${this.previewFilterLabel}`;
    }

    return `Mostrando ${this.previewRangeStart}-${this.previewRangeEnd} de ${totalRows} ${this.previewFilterLabel}`;
  }

  get previewEmptyMessage(): string {
    switch (this.previewFilter) {
      case "valid":
        return "No hay filas válidas para mostrar.";
      case "error":
        return "No hay filas con error para mostrar.";
      default:
        return "No hay filas para mostrar.";
    }
  }

  get errorSummaryCards(): Array<{ key: string; title: string; countLabel: string; detail: string; tone: "danger" | "warning" | "neutral" }> {
    if (!this.preview) {
      return [];
    }

    const counts = new Map<string, number>();
    for (const row of this.preview.rows) {
      for (const error of row.errors) {
        const label = this.translateError(error);
        counts.set(label, (counts.get(label) || 0) + 1);
      }
    }

    return Array.from(counts.entries())
      .map(([error, count]) => ({ ...this.describeImportError(error, count), key: error }))
      .sort((left, right) => right.count - left.count || left.title.localeCompare(right.title));
  }

  get errorSummaryHint(): string {
    if (!this.preview) {
      return "";
    }

    if (this.preview.validRows === 0 && this.preview.invalidRows === this.preview.totalRows) {
      if (this.hasExistingProductErrors()) {
        return `${this.existingProductErrorMessage()} Revisa el resumen o descarga las filas con error.`;
      }

      return "No hay filas nuevas para importar. Revisa los errores del archivo o descarga las filas con error.";
    }

    if (this.hasExistingProductErrors()) {
      return `${this.existingProductErrorMessage()} Revisa el resumen antes de importar.`;
    }

    return "Puedes importar las filas válidas y corregir aparte las filas con error.";
  }

  get duplicateBarcodeGroups(): Array<{ barcode: string; rowCount: number; rowNumbers: number[] }> {
    if (!this.preview) {
      return [];
    }

    const groups = new Map<string, number[]>();
    for (const row of this.preview.rows) {
      if (row.valid || !row.barcode) {
        continue;
      }

      if (!row.errors.some((error) => error.trim() === "Barcode is duplicated in file")) {
        continue;
      }

      const key = row.barcode.trim();
      const existing = groups.get(key) || [];
      existing.push(row.rowNumber);
      groups.set(key, existing);
    }

    return Array.from(groups.entries())
      .map(([barcode, rowNumbers]) => ({ barcode, rowCount: rowNumbers.length, rowNumbers }))
      .sort((left, right) => left.barcode.localeCompare(right.barcode));
  }

  get visibleDuplicateBarcodeGroups(): Array<{ barcode: string; rowCount: number; rowNumbers: number[] }> {
    return this.duplicateBarcodeGroups.slice(0, 10);
  }

  get previewBannerKind(): "success" | "warning" | "error" | null {
    if (!this.preview) {
      return null;
    }

    if (this.preview.validRows > 0 && this.preview.invalidRows === 0) {
      return "success";
    }

    if (this.preview.validRows > 0 && this.preview.invalidRows > 0) {
      return "warning";
    }

    if (this.preview.validRows === 0 && this.preview.invalidRows > 0) {
      return "error";
    }

    return null;
  }

  get previewBannerMessage(): string {
    if (!this.preview) {
      return "";
    }

    if (this.preview.validRows > 0 && this.preview.invalidRows === 0) {
      return "Validación terminada. Todas las filas están listas para importar.";
    }

    if (this.preview.validRows > 0 && this.preview.invalidRows > 0) {
      return "Validación completada con observaciones. Revisa el resumen y las filas con error.";
    }

    if (this.preview.validRows === 0 && this.preview.invalidRows > 0) {
      if (this.hasExistingProductErrors()) {
        return `Este archivo no tiene filas nuevas para importar. ${this.existingProductErrorMessage()}`;
      }

      return "No hay filas válidas para importar. Revisa el resumen y descarga las filas con error.";
    }

    return "";
  }

  private describeImportError(error: string, count: number): { title: string; countLabel: string; detail: string; tone: "danger" | "warning" | "neutral"; count: number } {
    const countLabel = count === 1 ? "1 fila afectada" : `${count} filas afectadas`;

    switch (error) {
      case "SKU already exists":
        return {
          title: "SKU ya existente",
          countLabel,
          detail: "Estos productos ya están registrados en el catálogo.",
          tone: "danger",
          count,
        };
      case "Barcode already exists":
        return {
          title: "Código de barras ya existente",
          countLabel,
          detail: "Revisa si se trata de productos duplicados o códigos compartidos.",
          tone: "danger",
          count,
        };
      case "SKU is duplicated in file":
        return {
          title: "SKU duplicado en el archivo",
          countLabel,
          detail: "Hay filas repetidas dentro del Excel.",
          tone: "warning",
          count,
        };
      case "Barcode is duplicated in file":
        return {
          title: "Código de barras duplicado en el archivo",
          countLabel,
          detail: "Hay códigos repetidos dentro del Excel.",
          tone: "warning",
          count,
        };
      default:
        return {
          title: this.translateError(error),
          countLabel,
          detail: "Revisa las filas con error o descarga el CSV para corregirlas.",
          tone: "neutral",
          count,
        };
    }
  }

  private hasExistingProductErrors(): boolean {
    return this.existingProductErrorRowCount() > 0;
  }

  private existingProductErrorMessage(): string {
    const count = this.existingProductErrorRowCount();

    if (count === 1) {
      return "1 fila ya existe en el catálogo.";
    }

    return `${count} filas ya existen en el catálogo.`;
  }

  private existingProductErrorRowCount(): number {
    if (!this.preview) {
      return 0;
    }

    return this.preview.rows.filter((row) =>
      row.errors.some((error) => {
        const current = error.trim();
        return current === "SKU already exists" || current === "Barcode already exists";
      }),
    ).length;
  }

  private readonly changeDetector = inject(ChangeDetectorRef);

  constructor(private readonly productImportService: ProductImportService) {}

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.preview = null;
    this.confirmResult = null;
    this.errorMessage = "";
    this.successMessage = "";
    this.previewPage = 1;

    const file = input.files?.item(0) || null;
    if (!file) {
      this.selectedFile = null;
      return;
    }

    if (!this.isXlsxFile(file)) {
      this.selectedFile = null;
      input.value = "";
      this.errorMessage = "Selecciona un archivo .xlsx válido.";
      return;
    }

    this.selectedFile = file;
  }

  setPreviewFilter(filter: "all" | "valid" | "error"): void {
    this.previewFilter = filter;
    this.previewPage = 1;
  }

  downloadTemplate(): void {
    this.downloadingTemplate = true;
    this.errorMessage = "";
    this.successMessage = "";

    this.productImportService.downloadTemplate().subscribe({
      next: (blob) => {
        this.downloadingTemplate = false;
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "products-import-template.xlsx";
        anchor.click();
        window.URL.revokeObjectURL(url);
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.downloadingTemplate = false;
        this.errorMessage = toHttpErrorMessage(
          error,
          "No se pudo descargar la plantilla.",
        );
        this.changeDetector.markForCheck();
      },
    });
  }

  downloadErrorRowsCsv(): void {
    if (!this.preview || this.preview.invalidRows === 0 || this.downloadingErrorCsv) {
      return;
    }

    this.downloadingErrorCsv = true;
    try {
      const rows = this.preview.rows.filter((row) => !row.valid);
      const headers = ["rowNumber", "sku", "barcode", "name", "category", "unit", "salePrice", "active", "errors"];
      const csvLines = [headers.join(",")];

      for (const row of rows) {
        csvLines.push([
          row.rowNumber,
          this.csvValue(row.sku),
          this.csvValue(row.barcode),
          this.csvValue(row.name),
          this.csvValue(row.category),
          this.csvValue(row.unit),
          this.csvValue(row.salePrice),
          this.csvValue(row.active),
          this.csvValue(row.errors.map((error) => this.translateError(error)).join("; ")),
        ].join(","));
      }

      const blob = new Blob(["\ufeff" + csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "productos_importacion_errores.csv";
      anchor.click();
      window.URL.revokeObjectURL(url);
    } finally {
      this.downloadingErrorCsv = false;
    }
  }

  validateFile(): void {
    if (!this.selectedFile) {
      this.errorMessage = "Selecciona un archivo .xlsx para validar.";
      return;
    }

    if (!this.isXlsxFile(this.selectedFile)) {
      this.errorMessage = "Selecciona un archivo .xlsx válido.";
      return;
    }

    this.previewLoading = true;
    this.preview = null;
    this.confirmResult = null;
    this.errorMessage = "";
    this.successMessage = "";
    this.previewPage = 1;
    this.previewFilter = "all";

    this.productImportService.preview(this.selectedFile).subscribe({
      next: (response) => {
        this.previewLoading = false;
        this.preview = response;
        this.previewPage = 1;
        this.previewFilter = "all";
        this.successMessage = "";
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.previewLoading = false;
        this.errorMessage = toHttpErrorMessage(
          error,
          "No se pudo validar el archivo.",
        );
        this.changeDetector.markForCheck();
      },
    });
  }

  confirmImport(): void {
    if (!this.preview || !this.selectedFile || this.previewLoading || this.confirmLoading) {
      if (!this.selectedFile) {
        this.errorMessage = "Selecciona un archivo .xlsx antes de confirmar la importación.";
      }
      return;
    }

    if (!this.isXlsxFile(this.selectedFile)) {
      this.errorMessage = "Selecciona un archivo .xlsx válido antes de confirmar.";
      return;
    }

    if (this.preview.validRows === 0) {
      return;
    }

    this.confirmLoading = true;
    this.errorMessage = "";
    this.successMessage = "";
    this.confirmResult = null;

    this.productImportService.confirmFile(this.selectedFile).subscribe({
      next: (response) => {
        this.confirmLoading = false;
        this.confirmResult = response;
        this.successMessage = `Importación finalizada. ${response.createdRows} producto(s) creado(s).`;
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.confirmLoading = false;
        this.errorMessage = toHttpErrorMessage(
          error,
          "No se pudo confirmar la importación.",
        );
        this.changeDetector.markForCheck();
      },
    });
  }

  canConfirm(): boolean {
    return !!this.preview && !!this.selectedFile && this.preview.validRows > 0 && !this.confirmLoading && !this.previewLoading;
  }

  goToPreviousPreviewPage(): void {
    if (this.previewPage > 1) {
      this.previewPage -= 1;
    }
  }

  goToNextPreviewPage(): void {
    if (this.previewPage < this.totalPreviewPages) {
      this.previewPage += 1;
    }
  }

  trackPreviewRow(_: number, row: ProductImportPreviewRow): number {
    return row.rowNumber;
  }

  translateError(message: string): string {
    const normalized = message.trim();

    const translations: Record<string, string> = {
      "SKU is required": "El SKU es obligatorio.",
      "SKU is duplicated in file": "El SKU está duplicado en el archivo.",
      "SKU already exists": "El SKU ya existe.",
      "Barcode is duplicated in file": "El código de barras está duplicado en el archivo.",
      "Barcode already exists": "El código de barras ya existe.",
      "Category not found": "La categoría no existe.",
      "Category is inactive": "La categoría está inactiva.",
      "Unit not found": "La unidad no existe.",
      "Unit is inactive": "La unidad está inactiva.",
      "salePrice must be >= 0": "El precio de venta debe ser mayor o igual a 0.",
      "salePrice is invalid": "El precio de venta no es válido.",
      "salePrice is required": "El precio de venta es obligatorio.",
      "Name is required": "El nombre es obligatorio.",
      "active is invalid": 'El estado no es válido. Usa "activo" o "inactivo".',
    };

    return translations[normalized] || message;
  }

  /** El servidor ya interpreta el estado ("true"/"false"); si no lo admite, devuelve el texto del archivo y se muestra tal cual. */
  translateActive(value: string | null): string {
    switch (value) {
      case "true":
        return "Activo";
      case "false":
        return "Inactivo";
      default:
        return value || "-";
    }
  }

  private isXlsxFile(file: File): boolean {
    return file.name.trim().toLowerCase().endsWith(".xlsx");
  }

  private csvValue(value: string | null): string {
    const text = value ?? "";
    const escaped = text.replace(/"/g, '""');
    return `"${escaped}"`;
  }
}

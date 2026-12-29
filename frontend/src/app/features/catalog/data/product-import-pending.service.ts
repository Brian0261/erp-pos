import { Injectable, signal } from "@angular/core";

export interface PendingImport {
  id: string;
  startedAt: string;
  fileName: string;
}

const STORAGE_KEY = "inktoy.catalog.import-pending";

/**
 * Marca en este navegador de una importación enviada cuyo resultado nadie llegó a ver. El servidor no permite consultar
 * si terminó: solo la retiran una respuesta concluyente o una persona que revisó el catálogo.
 */
@Injectable({ providedIn: "root" })
export class ProductImportPendingService {
  /** Respaldo en memoria para cuando el navegador no deja escribir: sobrevive a la navegación, no a una recarga. */
  private unstored: PendingImport | null = null;
  readonly current = signal<PendingImport | null>(null);

  constructor() {
    this.refresh();
  }

  /** Lectura fresca: otra pestaña pudo haber enviado o revisado una importación. */
  refresh(): PendingImport | null {
    const value = this.unstored ?? this.stored();
    this.current.set(value);
    return value;
  }

  /** Se anota antes de enviar, para que una recarga a mitad del envío no la pierda. */
  begin(fileName: string): string {
    const pending = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, startedAt: new Date().toISOString(), fileName };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
      this.unstored = null;
    } catch {
      this.unstored = pending;
    }
    this.current.set(pending);
    return pending.id;
  }

  /** Retira solo la importación indicada: una respuesta atrasada no puede retirar la de un envío posterior. */
  settle(id: string): void {
    if (this.refresh()?.id !== id) return;
    this.unstored = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Sin almacenamiento no había nada guardado que retirar.
    }
    this.current.set(null);
  }

  private stored(): PendingImport | null {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      return raw === null ? null : (JSON.parse(raw) as PendingImport);
    } catch {
      // Una marca ilegible sigue siendo una marca: ante la duda se bloquea hasta que alguien revise.
      return raw === null ? null : { id: raw, startedAt: "", fileName: "" };
    }
  }
}

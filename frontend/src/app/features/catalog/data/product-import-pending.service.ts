import { Injectable, signal } from "@angular/core";

export interface PendingImport {
  id: string;
  startedAt: string;
  fileName: string;
}

/** Turno de envío: la marca está anotada y ninguna otra pestaña puede anotar ni retirar otra hasta `release`. */
export interface ImportTurn {
  id: string;
  /** Retira la marca de este envío: su resultado se mostró o el servidor no lo procesó. */
  settle(): void;
  release(): void;
}

/** `busy`: hay un envío en curso. `pending`: hay uno sin resolver. `unavailable`: no se puede coordinar ni guardar. */
export type ImportRefusal = "busy" | "pending" | "unavailable";

const STORAGE_KEY = "inktoy.catalog.import-pending";
const TURN_LOCK = "inktoy.catalog.import-turn";

/**
 * Marca en este navegador de una importación enviada cuyo resultado nadie llegó a ver. El servidor no permite consultar
 * si terminó: solo la retiran una respuesta concluyente o una persona que revisó el catálogo.
 *
 * Comprobar y anotar, y dar por resuelta, ocurren dentro de un Web Lock que comparten las pestañas del navegador; quien
 * envía lo conserva hasta que su petición termina. Protege este navegador: no es idempotencia del servidor.
 */
@Injectable({ providedIn: "root" })
export class ProductImportPendingService {
  readonly current = signal<PendingImport | null>(null);

  constructor() {
    this.refresh();
  }

  /** Lectura fresca: otra pestaña pudo haber enviado o revisado una importación. */
  refresh(): PendingImport | null {
    const value = this.stored();
    this.current.set(value);
    return value;
  }

  /** Toma el turno y anota la marca antes de enviar, para que una recarga no la pierda. Sin marca guardada no se envía. */
  async begin(fileName: string): Promise<ImportTurn | ImportRefusal> {
    const release = await this.takeTurn();
    if (typeof release === "string") return release;
    const pending = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, startedAt: new Date().toISOString(), fileName };
    let refusal: ImportRefusal | null = null;
    try {
      if (localStorage.getItem(STORAGE_KEY) !== null) refusal = "pending";
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
    } catch {
      refusal = "unavailable";
    }
    if (refusal) {
      release();
      this.refresh();
      return refusal;
    }
    this.current.set(pending);
    return { id: pending.id, settle: () => this.settle(pending.id), release };
  }

  /** Retira una importación que una persona revisó; `false` si hay un envío en curso o no se puede coordinar. */
  async dismiss(id: string): Promise<boolean> {
    const release = await this.takeTurn();
    if (typeof release === "string") return false;
    try {
      this.settle(id);
      return true;
    } finally {
      release();
    }
  }

  /** Solo con el turno tomado y solo la indicada: una respuesta atrasada no retira la de un envío posterior. */
  private settle(id: string): void {
    if (this.refresh()?.id !== id) return;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      return; // La marca sigue guardada: se mantiene el bloqueo.
    }
    this.current.set(null);
  }

  /** Sin esperar: si otra pestaña tiene el turno se informa en vez de encolar un envío. */
  private takeTurn(): Promise<(() => void) | "busy" | "unavailable"> {
    return new Promise((resolve) => {
      if (!navigator.locks) {
        resolve("unavailable");
        return;
      }
      navigator.locks
        .request(TURN_LOCK, { ifAvailable: true }, (lock) =>
          lock ? new Promise<void>((release) => resolve(release)) : resolve("busy"))
        .catch(() => resolve("unavailable"));
    });
  }

  private stored(): PendingImport | null {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      if (raw === null) return null;
      const value = JSON.parse(raw) as PendingImport | null;
      if (typeof value?.id === "string") return value;
    } catch {
      // Se trata abajo como marca ilegible.
    }
    // Una marca ilegible sigue siendo una marca: ante la duda se bloquea hasta que alguien revise.
    return raw === null ? null : { id: raw, startedAt: "", fileName: "" };
  }
}

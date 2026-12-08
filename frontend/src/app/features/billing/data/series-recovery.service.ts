import { Injectable } from '@angular/core';
import { BillingSeriesResponse, ElectronicDocumentType } from './billing.models';

export interface SeriesEditorDraft {
  readonly row: Readonly<BillingSeriesResponse> | null;
  readonly value: {
    documentType: ElectronicDocumentType | null;
    series: string | null;
    currentNumber: number | null;
    environment: string | null;
    active: boolean | null;
  };
}

@Injectable({ providedIn: 'root' })
export class SeriesRecoveryService {
  private readonly drafts = new Map<string, SeriesEditorDraft>();
  private readonly pending = new Map<string, Set<string>>();

  saveDraft(actor: string, draft: SeriesEditorDraft): void {
    this.drafts.set(actor, draft);
  }

  takeDraft(actor: string): SeriesEditorDraft | undefined {
    const draft = this.drafts.get(actor);
    this.drafts.delete(actor);
    return draft;
  }

  recordUncertain(actor: string, keys: readonly string[]): void {
    const recorded = this.pending.get(actor) ?? new Set<string>();
    for (const key of keys) recorded.add(key);
    this.pending.set(actor, recorded);
  }

  reviewKeys(actor: string): ReadonlySet<string> | undefined {
    return this.pending.get(actor);
  }
}

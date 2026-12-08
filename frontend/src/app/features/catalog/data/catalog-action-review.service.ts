import { Injectable } from '@angular/core';
import { Product } from './catalog.models';

export interface CatalogActionReview {
  readonly row: Readonly<Product>;
  readonly kind: 'deactivate' | 'create-profile';
}

@Injectable({ providedIn: 'root' })
export class CatalogActionReviewService {
  private readonly pending = new Map<string, CatalogActionReview>();

  retain(actor: string, action: CatalogActionReview): void {
    this.pending.set(actor, { kind: action.kind, row: Object.freeze({ ...action.row }) });
  }

  find(actor: string): CatalogActionReview | undefined {
    return this.pending.get(actor);
  }

  resolve(actor: string): void {
    this.pending.delete(actor);
  }
}

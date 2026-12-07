import { Injectable } from '@angular/core';

import { TransferRequest } from './inventory.models';

@Injectable({ providedIn: 'root' })
export class TransferReviewService {
  private readonly uncertain = new Map<string, Set<string>>();

  requiresReview(actorId: string, payload: TransferRequest): boolean {
    const movements = this.uncertain.get(actorId);
    return !!movements && this.keys(payload).some(key => movements.has(key));
  }

  record(actorId: string, payload: TransferRequest): void {
    const movements = this.uncertain.get(actorId) ?? new Set<string>();
    for (const key of this.keys(payload)) movements.add(key);
    this.uncertain.set(actorId, movements);
  }

  private keys(payload: TransferRequest): string[] {
    return payload.items.map(({ productId }) => [payload.sourceWarehouseId, payload.targetWarehouseId, productId].join(':'));
  }
}

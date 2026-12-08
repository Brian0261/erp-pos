import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class OutboxReviewService {
  private readonly uncertain = new Map<string, Set<number>>();

  record(actorId: string, eventId: number): void {
    const events = this.uncertain.get(actorId) ?? new Set<number>();
    events.add(eventId);
    this.uncertain.set(actorId, events);
  }

  eventsFor(actorId: string): ReadonlySet<number> | undefined {
    return this.uncertain.get(actorId);
  }
}

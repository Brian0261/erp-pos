import { HttpContext } from "@angular/common/http";
import { Observable, Subscription, take } from "rxjs";
import { AuthService } from "../../../core/auth/auth.service";
import { BOUND_AUTH_CREDENTIALS, BoundAuthSessionError, createBoundAuthContext } from "../../../core/auth/bound-auth-context";
import { SESSION_MARKER_KEY } from '../../../core/auth/session-marker';

export class CatalogReadOwner {
  readonly subscriptions = new Subscription();
  private context: HttpContext | null = null;
  private retired = false;

  constructor(private readonly auth: AuthService, private readonly onRetire: () => void) {}

  open(): boolean {
    if (this.retired) return false;
    if (this.context) return this.current();
    try {
      this.context = createBoundAuthContext(this.auth.getSessionId());
      this.subscriptions.add(this.auth.credentialChanges$.subscribe(() => this.current()));
      return true;
    } catch {
      this.retire();
      return false;
    }
  }

  current(): boolean {
    if (!this.context || this.retired) return false;
    try {
      if (this.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId === this.auth.getSessionId()) return true;
    } catch {
      // An unreadable credential cannot own the view.
    }
    this.retire();
    return false;
  }

  contextForCurrent(): HttpContext | null {
    return this.current() ? this.context : null;
  }

  storage(event?: StorageEvent): void {
    if (!this.current()) return;
    if (event?.storageArea === localStorage
        && (event.key === null || event.key === SESSION_MARKER_KEY)) {
      this.retire();
    }
  }

  read<T>(request: (context: HttpContext) => Observable<T>, next: (result: T) => void,
    failure: (error: unknown) => void, lifetime = this.subscriptions): void {
    const context = this.context;
    if (!context || !this.current() || lifetime.closed) return;
    const active = () => !lifetime.closed && this.current();
    lifetime.add(request(context).pipe(take(1)).subscribe({
      next: value => { if (active()) next(value); },
      error: error => {
        if (!active()) return;
        if (error instanceof BoundAuthSessionError) this.retire();
        else failure(error);
      },
    }));
  }

  retire(): void {
    if (this.retired) return;
    this.retired = true;
    this.context = null;
    this.subscriptions.unsubscribe();
    this.onRetire();
  }
}

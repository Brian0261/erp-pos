import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable } from '@angular/core';
import {
  EMPTY, Observable, Subject, catchError, defer, filter, finalize, fromEvent, merge, takeUntil, tap, throwError,
} from 'rxjs';

import { environment } from '../../../environments/environment';
import { LoginRequest, LoginResponse, UserProfile } from './auth.models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly tokenStorageKey = 'erp_pos_token';
  private readonly credentialChanged = new Subject<void>();

  readonly credentialChanges$ = this.credentialChanged.asObservable();

  private activeLogin: Subject<void> | undefined;

  constructor(private readonly http: HttpClient) {}

  login(payload: LoginRequest): Observable<LoginResponse> {
    return defer(() => {
      const previousCredential = this.getToken();
      const previous = this.activeLogin;
      const invalidated = new Subject<void>();
      this.activeLogin = invalidated;
      previous?.next();
      // Completing the previous attempt can synchronously start or invalidate another login.
      if (this.activeLogin !== invalidated) {
        invalidated.complete();
        return EMPTY;
      }

      const ownsAttempt = () => this.activeLogin === invalidated && this.getToken() === previousCredential;
      const replacedElsewhere = fromEvent<StorageEvent>(window, 'storage').pipe(
        filter(event => event.storageArea === localStorage && (
          (event.key === this.tokenStorageKey && event.newValue !== previousCredential) ||
          (event.key === null && previousCredential !== null)
        )),
      );
      return this.http.post<LoginResponse>(`${environment.apiUrl}/auth/login`, payload).pipe(
        takeUntil(merge(invalidated, replacedElsewhere)),
        filter(ownsAttempt),
        tap(response => {
          localStorage.setItem(this.tokenStorageKey, response.accessToken);
          if (response.accessToken !== previousCredential) this.credentialChanged.next();
        }),
        catchError(error => ownsAttempt() ? throwError(() => error) : EMPTY),
        finalize(() => {
          if (this.activeLogin === invalidated) this.activeLogin = undefined;
          invalidated.complete();
        })
      );
    });
  }

  me(context?: HttpContext): Observable<UserProfile> {
    return this.http.get<UserProfile>(`${environment.apiUrl}/auth/me`, { context });
  }

  getToken(): string | null {
    return localStorage.getItem(this.tokenStorageKey);
  }

  isAuthenticated(): boolean {
    return !!this.getToken();
  }

  logout(): void {
    const pending = this.activeLogin;
    this.activeLogin = undefined;
    try {
      let hadCredential = false;
      try {
        hadCredential = this.getToken() !== null;
      } catch {
        // A denied read must not prevent clearing storage and cancelling the login.
      }
      localStorage.removeItem(this.tokenStorageKey);
      // A subscriber may start another login, so only cancel the captured attempt.
      if (hadCredential) this.credentialChanged.next();
    } finally {
      pending?.next();
    }
  }
}


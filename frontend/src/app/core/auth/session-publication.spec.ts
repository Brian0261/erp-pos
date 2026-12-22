import { coordinatedRequest } from './testing/coordinated-request';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { expect, it, vi } from 'vitest';

import { AuthService } from './auth.service';

it('publishes both completed logins even when their synthetic credentials are identical', async () => {
  const storageKey = 'erp_pos_session:localhost';
  const original = localStorage.getItem(storageKey);
  localStorage.removeItem(storageKey);
  TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
  const auth = TestBed.inject(AuthService);
  const http = TestBed.inject(HttpTestingController);
  const observed = vi.fn();
  const changes = auth.credentialChanges$.subscribe(observed);
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const done = firstValueFrom(auth.login({ usernameOrEmail: 'synthetic', password: 'synthetic-only' }));
      const submitted = await coordinatedRequest(http, { method: 'POST', url: '/api/v1/auth/login' });
      submitted.flush({ bindingId: 'synthetic-unchanged-credential', csrfToken: 'synthetic-csrf-token-0001' });
      await done;
      expect(auth.getBinding()).toBe('synthetic-unchanged-credential');
    }
    http.verify();
    expect(observed).toHaveBeenCalledTimes(2);
  } finally {
    changes.unsubscribe();
    TestBed.resetTestingModule();
    if (original === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, original);
  }
});

it('publishes a new verification boundary on a cached-document restore', async () => {
  const storageKey = 'erp_pos_session:localhost';
  const original = localStorage.getItem(storageKey);
  localStorage.removeItem(storageKey);
  TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
  const auth = TestBed.inject(AuthService);
  const http = TestBed.inject(HttpTestingController);
  const observed = vi.fn();
  const changes = auth.credentialChanges$.subscribe(observed);
  try {
    const done = firstValueFrom(auth.login({ usernameOrEmail: 'synthetic', password: 'synthetic-only' }));
    (await coordinatedRequest(http, { method: 'POST', url: '/api/v1/auth/login' })).flush({ bindingId: 'synthetic-lifecycle', csrfToken: 'synthetic-csrf-token-0001' });
    await done;
    observed.mockClear();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(observed.mock.calls).toEqual([[undefined]]);
    http.verify();
  } finally {
    changes.unsubscribe();
    TestBed.resetTestingModule();
    if (original === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, original);
  }
});

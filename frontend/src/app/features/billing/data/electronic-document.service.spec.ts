import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/auth/auth.service';
import { createAuthDouble } from '../../../core/auth/testing/auth-double';
import { createBoundAuthContext } from '../../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../../core/interceptors/jwt.interceptor';
import { ElectronicDocumentService } from './electronic-document.service';
import { CreateElectronicDocumentFromSaleRequest } from './billing.models';

describe('ElectronicDocumentService optional bound HTTP context', () => {
  let service: ElectronicDocumentService;
  let http: HttpTestingController;
  const token = 'synthetic-document-credential';
  const payload: CreateElectronicDocumentFromSaleRequest = {
    documentType: 'INVOICE',
    billingSeriesId: 21,
    customerName: 'Cliente sintético',
    customerDocument: '20123456789',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: createAuthDouble({ getSessionId: () => token, requestCredential: () => ({ owner: token, binding: token, csrf: 'synthetic-csrf-token-0001' }) }) },
      ],
    });
    service = TestBed.inject(ElectronicDocumentService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  for (const payload of [
    null,
    {},
    { content: null },
    { content: [], items: [{ id: 9, saleId: 77 }] },
    [{ id: 9 }],
    [{ id: 9, saleId: 78 }],
  ]) {
    it('rejects an unverified sale-document response: ' + JSON.stringify(payload), () => {
      const onUnexpectedNext = vi.fn();
      const onError = vi.fn();
      service.listBySaleId(77, createBoundAuthContext(token)).subscribe({
        next: onUnexpectedNext,
        error: onError,
      });
      const request = http.expectOne(r => r.url.endsWith('/billing/documents'));
      expect(request.request.method).toBe('GET');
      request.flush(payload);
      expect(onUnexpectedNext, 'Must not certify absence').not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
    });
  }

  for (const payload of [[], { content: [] }, { items: [] }, { data: [] }]) {
    it('accepts a successful supported empty list: ' + JSON.stringify(payload), () => {
      let result: unknown;
      service.listBySaleId(77).subscribe(rows => { result = rows; });
      http.expectOne(r => r.url.endsWith('/billing/documents')).flush(payload);
      expect(result).toEqual([]);
    });
  }

  for (const bound of [false, true]) {
    it('preserves document creation without changing its contract, bound=' + bound, () => {
      const context = bound ? createBoundAuthContext(token) : undefined;
      service.createFromSale(77, payload, context).subscribe();
      const request = http.expectOne(r => r.url.endsWith('/billing/documents/from-sale/77'));
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBe(payload);
      expect(request.request.headers.get('X-Inktoy-Session')).toBe(token);
      if (context) expect(request.request.context).toBe(context);
      expect(JSON.stringify(request.request.body)).not.toContain(token);
      request.flush({ id: 901 });
    });

    it('propagates the recovery context through listBySaleId and filters without a POST, bound=' + bound, () => {
      const context = bound ? createBoundAuthContext(token) : undefined;
      let ids: number[] | undefined;
      service.listBySaleId(77, context).subscribe(rows => { ids = rows.map(row => row.id); });
      const request = http.expectOne(r => r.url.endsWith('/billing/documents'));
      expect(request.request.method).toBe('GET');
      expect(request.request.params.get('saleId')).toBe('77');
      expect(request.request.headers.get('X-Inktoy-Session')).toBe(token);
      if (context) expect(request.request.context).toBe(context);
      request.flush([{ id: 901, saleId: 77 }, { id: 902, saleId: 78 }]);
      expect(ids).toEqual([901]);
    });
  }
});

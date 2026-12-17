import { HttpClient, HttpContext, HttpParams } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { Observable } from "rxjs";

import { environment } from "../../../../environments/environment";
import {
  AdministrativeCloseCashRegisterRequest,
  CashOperationState,
  CashRegisterResponse,
  CashRegisterStatus,
  CashSupervisionOperation,
  CashSupervisionPage,
  CashSupervisionSession,
  CloseCashRegisterRequest,
  OpenCashRegisterRequest,
} from "./sales.models";

@Injectable({ providedIn: "root" })
export class CashRegisterService {
  private readonly endpoint = `${environment.apiUrl}/cash-registers`;

  constructor(private readonly http: HttpClient) {}

  open(payload: OpenCashRegisterRequest): Observable<CashRegisterResponse> {
    return this.http.post<CashRegisterResponse>(
      `${this.endpoint}/open`,
      payload,
    );
  }

  current(context?: HttpContext): Observable<CashRegisterResponse> {
    return this.http.get<CashRegisterResponse>(`${this.endpoint}/current`, { context });
  }

  getById(id: number, context?: HttpContext): Observable<CashRegisterResponse> {
    return this.http.get<CashRegisterResponse>(`${this.endpoint}/${id}`, { context });
  }

  close(
    id: number,
    payload: CloseCashRegisterRequest,
    context?: HttpContext,
  ): Observable<CashRegisterResponse> {
    return this.http.post<CashRegisterResponse>(
      `${this.endpoint}/${id}/close`,
      payload,
      { context },
    );
  }

  /** R0 (ADMIN/SUPERVISOR without CAJERO): cash sessions of every owner, newest first. Read-only. */
  listSessions(
    query: { status: CashRegisterStatus; page: number; size: number },
    context: HttpContext,
  ): Observable<CashSupervisionPage<CashSupervisionSession>> {
    const params = new HttpParams().set("status", query.status).set("page", query.page).set("size", query.size);
    return this.http.get<CashSupervisionPage<CashSupervisionSession>>(this.endpoint, { context, params });
  }

  /** R1 (ADMIN/SUPERVISOR without CAJERO): durable operations bound to one cash session. Read-only. */
  listOperations(
    id: number,
    query: { state: CashOperationState | null; page: number; size: number },
    context: HttpContext,
  ): Observable<CashSupervisionPage<CashSupervisionOperation>> {
    let params = new HttpParams().set("page", query.page).set("size", query.size);
    if (query.state) params = params.set("state", query.state);
    return this.http.get<CashSupervisionPage<CashSupervisionOperation>>(`${this.endpoint}/${id}/operations`, { context, params });
  }

  /**
   * W1 (ADMIN without CAJERO): exceptional close of ANOTHER user's cash. A single attempt per call: the caller must never
   * repeat it automatically; after any inconclusive answer the state is read with `getById`.
   */
  administrativeClose(
    id: number,
    payload: AdministrativeCloseCashRegisterRequest,
    context: HttpContext,
  ): Observable<CashRegisterResponse> {
    return this.http.post<CashRegisterResponse>(`${this.endpoint}/${id}/administrative-close`, payload, { context });
  }
}

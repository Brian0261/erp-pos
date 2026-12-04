import { HttpClient, HttpContext } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { Observable } from "rxjs";

import { environment } from "../../../../environments/environment";
import {
  CashRegisterResponse,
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
}

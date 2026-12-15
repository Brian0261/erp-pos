import { HttpClient, HttpContext, HttpParams } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { Observable } from "rxjs";

import { environment } from "../../../../environments/environment";
import {
  PageResponse,
  Product,
  ProductCreateRequest,
  ProductLookupResponse,
  ProductUpdateRequest,
} from "./catalog.models";

export interface DeletionReview {
  id: number;
  name: string;
  sku: string;
  active: boolean;
  eligible: boolean;
  reasons: string[];
  revision: string;
}

export interface ProductListFilters {
  q?: string;
  categoryId?: number;
  active?: boolean;
  barcodeStatus?: "WITH_BARCODE" | "WITHOUT_BARCODE";
}

@Injectable({ providedIn: "root" })
export class ProductService {
  private readonly endpoint = `${environment.apiUrl}/products`;

  constructor(private readonly http: HttpClient) {}

  deletionEligibility(id: number, context: HttpContext) {
    return this.http.get<DeletionReview>(this.endpoint + "/" + id + "/deletion-eligibility", { context });
  }

  permanentDelete(id: number, expectedRevision: string, actionId: string, currentPassword: string, context: HttpContext) {
    return this.http.post<{ productId: number; actionId: string }>(this.endpoint + "/" + id + "/permanent-delete",
      { expectedRevision, actionId, currentPassword }, { context });
  }

  list(
    page: number,
    size: number,
    filters?: ProductListFilters,
    context?: HttpContext,
  ): Observable<PageResponse<Product>> {
    let params = new HttpParams()
      .set("page", page)
      .set("size", size)
      .set("sort", "updatedAt,desc");

    const query = filters?.q?.trim();
    if (query) {
      params = params.set("q", query);
    }
    if (filters?.categoryId !== undefined) {
      params = params.set("categoryId", filters.categoryId);
    }
    if (filters?.active !== undefined) {
      params = params.set("active", filters.active);
    }
    if (filters?.barcodeStatus) {
      params = params.set("barcodeStatus", filters.barcodeStatus);
    }

    return this.http.get<PageResponse<Product>>(this.endpoint, { params, context });
  }

  search(query: string): Observable<Product[]> {
    const params = new HttpParams().set("q", query);
    return this.http.get<Product[]>(`${this.endpoint}/search`, { params });
  }

  lookup(
    query: string,
    active = true,
    limit = 10,
    context?: HttpContext,
  ): Observable<ProductLookupResponse[]> {
    let params = new HttpParams()
      .set("q", query)
      .set("active", String(active))
      .set("limit", String(limit));

    return this.http.get<ProductLookupResponse[]>(`${this.endpoint}/lookup`, {
      params, context,
    });
  }

  getById(id: number, context?: HttpContext): Observable<Product> {
    return this.http.get<Product>(`${this.endpoint}/${id}`, { context });
  }

  create(payload: ProductCreateRequest): Observable<Product> {
    return this.http.post<Product>(this.endpoint, payload);
  }

  update(id: number, payload: ProductUpdateRequest): Observable<Product> {
    return this.http.put<Product>(`${this.endpoint}/${id}`, payload);
  }

  deactivate(id: number, context?: HttpContext): Observable<void> {
    return this.http.delete<void>(`${this.endpoint}/${id}`, { context });
  }
}

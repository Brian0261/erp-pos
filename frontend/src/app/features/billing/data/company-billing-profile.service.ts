import { HttpClient, HttpContext, HttpErrorResponse, HttpResponse } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { catchError, map, of, timeout } from "rxjs";
import { environment } from "../../../../environments/environment";
import { Proof } from "../../../shared/security/sensitive-action";
import { BillingEnvironment, CompanyBillingProfileRequest, CompanyBillingProfileResponse } from "./billing.models";

export type ProfileSlot =
  | { profile: CompanyBillingProfileResponse; etag: string }
  | { profile: null; absenceRevision: string };

@Injectable({ providedIn: "root" })
export class CompanyBillingProfileService {
  private readonly endpoint = environment.apiUrl + "/billing/company-profile";
  constructor(private readonly http: HttpClient) {}

  private parse(response: HttpResponse<CompanyBillingProfileResponse>, env: BillingEnvironment): ProfileSlot {
    const etag = response.headers.get("ETag");
    const profile = response.body;
    if (!profile || profile.environment !== env || !Number.isSafeInteger(profile.id) || profile.id <= 0
        || !etag || !new RegExp('^"billing-profile-' + env + '-' + profile.id + '-v[0-9]+"$').test(etag)) {
      throw new Error("No se pudo comprobar la revisión del perfil.");
    }
    return { profile, etag };
  }

  get(env: BillingEnvironment, context: HttpContext) {
    return this.http.get<CompanyBillingProfileResponse>(this.endpoint, {
      params: { environment: env }, context, observe: "response",
    }).pipe(
      timeout(15000),
      map(response => this.parse(response, env)),
      catchError((e: HttpErrorResponse) => {
        if (e.status === 404 && e.error?.code === "BILLING_PROFILE_NOT_FOUND"
            && new RegExp("^" + env + "-[0-9]+$").test(e.error.absenceRevision)) {
          return of<ProfileSlot>({ profile: null, absenceRevision: e.error.absenceRevision });
        }
        return of(null);
      }),
    );
  }

  save(payload: CompanyBillingProfileRequest, slot: ProfileSlot, proof: Proof, context: HttpContext) {
    const options = { params: { environment: payload.environment }, context, observe: "response" as const };
    const request = slot.profile
      ? this.http.put<CompanyBillingProfileResponse>(this.endpoint, { ...payload, ...proof },
          { ...options, headers: { "If-Match": slot.etag } })
      : this.http.post<CompanyBillingProfileResponse>(this.endpoint, { ...payload, ...proof, absenceRevision: slot.absenceRevision },
          { ...options, headers: { "If-None-Match": "*" } });
    return request.pipe(timeout(20000), map(response => this.parse(response,payload.environment)));
  }
}

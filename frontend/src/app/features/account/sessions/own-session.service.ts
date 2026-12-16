import { Injectable, inject } from "@angular/core";
import { HttpClient, HttpContext } from "@angular/common/http";
import { AuthService, LoginUncertainError } from "../../../core/auth/auth.service";
import { SessionState } from "../../../core/auth/auth.models";
import { environment } from "../../../../environments/environment";
import { Proof } from "../../../shared/security/sensitive-action";

export interface SessionEntry { sessionRef: string; createdAt: string; lastSeenAt: string; expiresAt: string; }
export interface SessionList {
  currentSession: SessionEntry;
  otherSessions: SessionEntry[];
  complete: boolean;
  hasMore: boolean;
  nextCursor: string | null;
}
interface RevocationResponse { result: string; affectedCount: number; session?: SessionState; }

@Injectable({ providedIn: "root" })
export class OwnSessionService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly url = environment.apiUrl + "/auth/sessions";
  private rotationNotice: { owner: string; message: string } | null = null;

  rememberRotation(message: string): void {
    const owner = this.auth.getSessionId();
    if (owner) this.rotationNotice = { owner, message };
  }

  takeRotationNotice(): string | null {
    const notice = this.rotationNotice;
    this.rotationNotice = null;
    return notice && notice.owner === this.auth.getSessionId() ? notice.message : null;
  }

  list(cursor: string | null, context: HttpContext) {
    return this.http.get<SessionList>(this.url, { context, params: cursor ? { cursor } : {} });
  }

  close(refs: string[], all: boolean, proof: Proof) {
    const target = all ? { expectedSessionRefs: refs } : { sessionRefs: refs };
    return this.auth.rotateForAction(context => this.http.post<RevocationResponse>(
      this.url + (all ? "/revoke-others" : "/revoke"), { ...proof, ...target }, { context }), response => {
      if (response?.result === "ALREADY_ENDED" && !all && refs.length === 1
          && response.affectedCount === 0 && !response.session) return null;
      if (response?.result === "APPLIED" && response.affectedCount === refs.length && response.session) {
        return response.session;
      }
      throw new LoginUncertainError(false);
    });
  }

  changePassword(currentPassword: string, newPassword: string) {
    return this.auth.rotateForAction(context => this.http.post<SessionState>(
      environment.apiUrl + "/auth/password/change", { currentPassword, newPassword }, { context }), response => {
      if (!response) throw new LoginUncertainError(false);
      return response;
    });
  }
}

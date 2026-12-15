import { Injectable, inject } from "@angular/core";
import { HttpClient, HttpContext } from "@angular/common/http";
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

@Injectable({ providedIn: "root" })
export class OwnSessionService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiUrl + "/auth/sessions";

  list(cursor: string | null, context: HttpContext) {
    return this.http.get<SessionList>(this.url, { context, params: cursor ? { cursor } : {} });
  }

  close(refs: string[], all: boolean, proof: Proof, context: HttpContext) {
    const target = all ? { expectedSessionRefs: refs } : { sessionRefs: refs };
    return this.http.post<{ result: string; affectedCount: number }>(this.url + (all ? "/revoke-others" : "/revoke"),
      { ...proof, ...target }, { context });
  }
}

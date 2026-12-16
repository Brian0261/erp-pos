package com.erppos.backend.erp.security.adapter.rest;

import com.erppos.backend.erp.security.application.OwnSessionApplicationService;
import com.erppos.backend.erp.security.application.port.OwnSessionStore;
import com.erppos.backend.erp.security.application.sensitive.SensitiveActionVerifier;
import com.erppos.backend.erp.security.adapter.security.AuthHttp;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/auth/sessions")
public class OwnSessionController {
    public record Revoke(UUID actionId, List<UUID> sessionRefs,
                         @JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String currentPassword) {
        @Override public String toString() { return "Revoke[redacted]"; }
    }
    public record Others(UUID actionId, List<UUID> expectedSessionRefs,
                         @JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String currentPassword) {
        @Override public String toString() { return "Others[redacted]"; }
    }
    private final OwnSessionApplicationService service;
    private final AuthSecuritySettings settings;

    public OwnSessionController(OwnSessionApplicationService service, AuthSecuritySettings settings) {
        this.service = service;
        this.settings = settings;
    }
    @GetMapping public OwnSessionStore.Page list(@RequestParam(required=false) UUID cursor) {
        return service.list(cursor);
    }
    @PostMapping("/revoke") public ResponseEntity<Revocation> revoke(@RequestBody Revoke r) {
        return response(service.revoke(r.actionId(),r.sessionRefs(),false,r.currentPassword()));
    }
    @PostMapping("/revoke-others") public ResponseEntity<Revocation> others(@RequestBody Others r) {
        return response(service.revoke(r.actionId(),r.expectedSessionRefs(),true,r.currentPassword()));
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Revocation(String result, int affectedCount, SessionStateResponse session) {}

    private ResponseEntity<Revocation> response(SensitiveActionVerifier.FormalResult<OwnSessionApplicationService.Result> result) {
        var response = ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store");
        SessionStateResponse session = null;
        if (result.successor() != null) {
            response.header(HttpHeaders.SET_COOKIE,
                    AuthHttp.sessionCookie(settings.cookieName(), result.successor().cookieValue()).toString());
            session = SessionStateResponse.from(result.successor());
        }
        return response.body(new Revocation(result.value().result(), result.value().affectedCount(), session));
    }
}

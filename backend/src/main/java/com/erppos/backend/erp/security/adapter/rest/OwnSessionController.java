package com.erppos.backend.erp.security.adapter.rest;

import com.erppos.backend.erp.security.application.OwnSessionApplicationService;
import com.erppos.backend.erp.security.application.port.OwnSessionStore;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;
import java.util.UUID;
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
    public OwnSessionController(OwnSessionApplicationService service) { this.service = service; }
    @GetMapping public OwnSessionStore.Page list(@RequestParam(required=false) UUID cursor) {
        return service.list(cursor);
    }
    @PostMapping("/revoke") public OwnSessionApplicationService.Result revoke(@RequestBody Revoke r) {
        return service.revoke(r.actionId(),r.sessionRefs(),false,r.currentPassword());
    }
    @PostMapping("/revoke-others") public OwnSessionApplicationService.Result others(@RequestBody Others r) {
        return service.revoke(r.actionId(),r.expectedSessionRefs(),true,r.currentPassword());
    }
}

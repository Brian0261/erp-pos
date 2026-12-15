package com.erppos.backend.erp.security.adapter.rest;

import java.util.UUID;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import com.erppos.backend.erp.security.application.sensitive.SensitiveActionVerifier;
import org.springframework.web.bind.annotation.*;

@RestController
public class SensitiveActionReceiptController {
    private final SensitiveActionVerifier verifier;
    public SensitiveActionReceiptController(SensitiveActionVerifier verifier) { this.verifier = verifier; }

    @GetMapping("/api/v1/auth/sensitive-actions/{actionId}")
    public Receipt receipt(@PathVariable UUID actionId, @RequestParam Operation operation,
            @RequestParam String targetDigest) {
        return verifier.receipt(actionId, operation, targetDigest);
    }
}

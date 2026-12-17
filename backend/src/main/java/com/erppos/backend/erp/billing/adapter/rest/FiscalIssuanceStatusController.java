package com.erppos.backend.erp.billing.adapter.rest;

import com.erppos.backend.erp.billing.adapter.dto.FiscalIssuanceStatusResponse;
import com.erppos.backend.erp.billing.domain.port.FiscalIssuanceCapabilityPort;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * COMM-RECOVERY-2 B1. Solo lectura: informa a la interfaz si la emision fiscal integrada esta disponible.
 * La interfaz nunca es la autoridad; el backend rechaza las mutaciones fiscales con la misma capacidad.
 */
@RestController
@RequestMapping("/api/v1/billing/issuance-status")
public class FiscalIssuanceStatusController {

    private final FiscalIssuanceCapabilityPort capability;

    public FiscalIssuanceStatusController(FiscalIssuanceCapabilityPort capability) {
        this.capability = capability;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('ADMIN','SUPERVISOR','CAJERO')")
    public ResponseEntity<FiscalIssuanceStatusResponse> status() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new FiscalIssuanceStatusResponse(capability.mode()));
    }
}

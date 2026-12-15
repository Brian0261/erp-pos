package com.erppos.backend.erp.admin.cleanup.adapter.rest;

import jakarta.validation.constraints.NotBlank;

import java.util.List;

public record ProductCleanupExecuteRequest(
        List<Long> productIds,
        List<String> skus,
        @NotBlank String confirmationText, java.util.UUID actionId, String revision,
        @com.fasterxml.jackson.annotation.JsonProperty(access=com.fasterxml.jackson.annotation.JsonProperty.Access.WRITE_ONLY)
        String currentPassword
) {
    @Override public String toString() { return "ProductCleanupExecuteRequest[redacted]"; }
}

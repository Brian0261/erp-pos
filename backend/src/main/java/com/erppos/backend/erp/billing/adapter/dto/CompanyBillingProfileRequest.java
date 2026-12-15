package com.erppos.backend.erp.billing.adapter.dto;

import com.erppos.backend.erp.billing.domain.model.BillingEnvironment;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public record CompanyBillingProfileRequest(
        @NotBlank @Pattern(regexp = "^[0-9]{11}$") String ruc,
        @NotBlank String legalName,
        @NotBlank String fiscalAddress,
        @NotNull BillingEnvironment environment,
        @Deprecated
        String certificatePath,
        @Deprecated
        String certificatePassword,
        String certificateSecretRef,
        String certificatePasswordSecretRef,
        String providerSecretRef,
        String certificateAlias,
        String secretProvider,
        Boolean active,
        java.util.UUID actionId,
        String absenceRevision,
        @com.fasterxml.jackson.annotation.JsonProperty(access=com.fasterxml.jackson.annotation.JsonProperty.Access.WRITE_ONLY)
        String currentPassword
) {
    @Override public String toString() { return "CompanyBillingProfileRequest[redacted]"; }
}


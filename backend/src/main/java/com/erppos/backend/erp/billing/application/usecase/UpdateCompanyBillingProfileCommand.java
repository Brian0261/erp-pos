package com.erppos.backend.erp.billing.application.usecase;

import com.erppos.backend.erp.billing.domain.model.BillingEnvironment;

public record UpdateCompanyBillingProfileCommand(
        String ruc,
        String legalName,
        String fiscalAddress,
        BillingEnvironment environment,
        String certificatePath,
        String certificatePassword,
        String certificateSecretRef,
        String certificatePasswordSecretRef,
        String providerSecretRef,
        String certificateAlias,
        String secretProvider,
        Boolean active
) {
    @Override public String toString() { return "UpdateCompanyBillingProfileCommand[redacted]"; }
    public UpdateCompanyBillingProfileCommand(
            String ruc,
            String legalName,
            String fiscalAddress,
            BillingEnvironment environment,
            String certificatePath,
            String certificatePassword,
            Boolean active
    ) {
        this(ruc, legalName, fiscalAddress, environment, certificatePath, certificatePassword, null, null, null, null, null, active);
    }
}


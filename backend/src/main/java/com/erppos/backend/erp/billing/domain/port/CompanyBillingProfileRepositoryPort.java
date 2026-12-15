package com.erppos.backend.erp.billing.domain.port;

import com.erppos.backend.erp.billing.domain.model.BillingEnvironment;
import com.erppos.backend.erp.billing.domain.model.CompanyBillingProfile;

import java.util.Optional;

public interface CompanyBillingProfileRepositoryPort {
    /** Serializes transitions of the active slot, including an empty slot. */
    void lockEnvironment(BillingEnvironment environment);
    long generation(BillingEnvironment environment);
    Optional<CompanyBillingProfile> lockActive(BillingEnvironment environment);
    CompanyBillingProfile save(CompanyBillingProfile profile);
    Optional<CompanyBillingProfile> findActiveByEnvironment(BillingEnvironment environment);
}


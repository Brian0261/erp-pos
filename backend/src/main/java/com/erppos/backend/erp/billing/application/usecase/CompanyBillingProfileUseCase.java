package com.erppos.backend.erp.billing.application.usecase;

import com.erppos.backend.erp.billing.domain.model.BillingEnvironment;
import com.erppos.backend.erp.billing.domain.model.CompanyBillingProfile;
import java.util.UUID;

public interface CompanyBillingProfileUseCase {
    record Slot(CompanyBillingProfile profile, String absenceRevision) {}
    record Expected(long id, long version) {}
    Slot get(BillingEnvironment environment);
    CompanyBillingProfile create(CreateCompanyBillingProfileCommand command, UUID actionId,
                                 String absenceRevision, String password);
    CompanyBillingProfile update(UpdateCompanyBillingProfileCommand command, UUID actionId,
                                 Expected expected, String password);
}

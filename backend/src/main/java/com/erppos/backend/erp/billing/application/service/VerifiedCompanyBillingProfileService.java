package com.erppos.backend.erp.billing.application.service;

import com.erppos.backend.erp.billing.application.usecase.*;
import com.erppos.backend.erp.billing.domain.model.*;
import com.erppos.backend.erp.billing.domain.port.CompanyBillingProfileRepositoryPort;
import com.erppos.backend.erp.security.application.sensitive.*;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@Service
@PreAuthorize("hasRole('ADMIN')")
public class VerifiedCompanyBillingProfileService implements CompanyBillingProfileUseCase {
    private final CompanyBillingProfileRepositoryPort profiles;
    private final CompanyBillingProfileApplicationService rules;
    private final SensitiveActionVerifier verifier;

    public VerifiedCompanyBillingProfileService(CompanyBillingProfileRepositoryPort profiles,
            AuditUserProvider actor, SensitiveActionVerifier verifier) {
        this.profiles = profiles;
        this.rules = new CompanyBillingProfileApplicationService(profiles, actor);
        this.verifier = verifier;
    }

    private Slot slot(BillingEnvironment env) {
        profiles.lockEnvironment(env);
        return profiles.lockActive(env).map(profile -> new Slot(profile, null))
                .orElseGet(() -> new Slot(null, env.name() + "-" + profiles.generation(env)));
    }

    public Slot get(BillingEnvironment env) { return verifier.read(true, actor -> slot(env)); }

    public CompanyBillingProfile create(CreateCompanyBillingProfileCommand command, UUID actionId,
            String absence, String password) {
        if (absence == null || absence.isBlank()) throw reject(428,"ABSENCE_REVISION_REQUIRED");
        var action = new SensitiveAction(actionId, Operation.BILLING_PROFILE_CREATED, command.environment().name());
        return verifier.execute(action, password, check -> {
            if (!absence.equals(slot(command.environment()).absenceRevision())) throw reject(412,"PROFILE_CHANGED");
            check.beforeWrite();
            try {
                return effect(rules.create(command),1);
            } catch (DataIntegrityViolationException ex) {
                if (ex.getMostSpecificCause().getMessage().contains("uq_company_billing_profile_env_active"))
                    throw reject(412,"PROFILE_CHANGED");
                throw ex;
            }
        });
    }

    public CompanyBillingProfile update(UpdateCompanyBillingProfileCommand command, UUID actionId,
            Expected expected, String password) {
        var action = new SensitiveAction(actionId,Operation.BILLING_PROFILE_UPDATED,
                command.environment().name() + ":" + expected.id());
        return verifier.execute(action, password, check -> {
            var current = slot(command.environment()).profile();
            if (current == null || current.id() != expected.id() || current.version() != expected.version())
                throw reject(412,"PROFILE_CHANGED");
            check.beforeWrite();
            try {
                var updated = rules.update(command);
                return effect(updated,updated.version() == expected.version() ? 0 : 1);
            } catch (OptimisticLockingFailureException ex) {
                throw reject(412,"PROFILE_CHANGED");
            }
        });
    }

    private static Effect<CompanyBillingProfile> effect(CompanyBillingProfile p,int count) {
        return new Effect<>(p,count,p.id(),p.environment().name(),p.version(),null,null);
    }
}

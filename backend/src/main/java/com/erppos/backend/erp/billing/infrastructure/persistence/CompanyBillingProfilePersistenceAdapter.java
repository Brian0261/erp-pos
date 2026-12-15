package com.erppos.backend.erp.billing.infrastructure.persistence;

import com.erppos.backend.erp.billing.domain.model.BillingEnvironment;
import com.erppos.backend.erp.billing.domain.model.CompanyBillingProfile;
import com.erppos.backend.erp.billing.domain.port.CompanyBillingProfileRepositoryPort;
import com.erppos.backend.erp.billing.infrastructure.mapper.CompanyBillingProfileMapper;
import org.springframework.stereotype.Component;

import java.util.Optional;

@Component
public class CompanyBillingProfilePersistenceAdapter implements CompanyBillingProfileRepositoryPort {

    private final CompanyBillingProfileJpaRepository profileJpaRepository;
    private final org.springframework.jdbc.core.JdbcTemplate jdbc;

    public CompanyBillingProfilePersistenceAdapter(CompanyBillingProfileJpaRepository profileJpaRepository,
            org.springframework.jdbc.core.JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.profileJpaRepository = profileJpaRepository;
    }

    @Override
    public void lockEnvironment(BillingEnvironment environment) {
        jdbc.queryForList("select pg_advisory_xact_lock(231042,?)", switch (environment) {
            case LOCAL -> 1; case BETA -> 2; case PROD -> 3;
        });
    }

    @Override
    public long generation(BillingEnvironment environment) {
        // Rows are never removed. Count strictly increases on every creation, even after deactivation.
        return jdbc.queryForObject("select count(*) from company_billing_profile where environment=?",
                Long.class, environment.name());
    }

    @Override
    public Optional<CompanyBillingProfile> lockActive(BillingEnvironment environment) {
        return profileJpaRepository.lockActive(environment).map(CompanyBillingProfileMapper::toDomain);
    }

    @Override
    @org.springframework.transaction.annotation.Transactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public CompanyBillingProfile save(CompanyBillingProfile profile) {
        CompanyBillingProfileEntity entity;
        if (profile.id() == null) {
            entity = CompanyBillingProfileMapper.toEntity(profile);
        } else {
            entity = profileJpaRepository.findById(profile.id()).orElseThrow(
                    () -> com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject(412,"PROFILE_CHANGED"));
            if (entity.getVersion() != profile.version() || !entity.isActive() || entity.getEnvironment()!=profile.environment())
                throw com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject(412,"PROFILE_CHANGED");
            CompanyBillingProfileMapper.merge(entity, profile);
        }
        return CompanyBillingProfileMapper.toDomain(profileJpaRepository.saveAndFlush(entity));
    }

    @Override
    public Optional<CompanyBillingProfile> findActiveByEnvironment(BillingEnvironment environment) {
        return profileJpaRepository.findByEnvironmentAndActiveTrue(environment).map(CompanyBillingProfileMapper::toDomain);
    }
}


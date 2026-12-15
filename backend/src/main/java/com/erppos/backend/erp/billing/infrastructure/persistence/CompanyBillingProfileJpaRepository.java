package com.erppos.backend.erp.billing.infrastructure.persistence;

import com.erppos.backend.erp.billing.domain.model.BillingEnvironment;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface CompanyBillingProfileJpaRepository extends JpaRepository<CompanyBillingProfileEntity, Long> {
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("select p from CompanyBillingProfileEntity p where p.environment = ?1 and p.active = true")
    Optional<CompanyBillingProfileEntity> lockActive(BillingEnvironment environment);
    Optional<CompanyBillingProfileEntity> findByEnvironmentAndActiveTrue(BillingEnvironment environment);
}


package com.erppos.backend.erp.sales.infrastructure.persistence;

import com.erppos.backend.erp.sales.domain.model.CashRegisterSession;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;
import com.erppos.backend.erp.sales.domain.port.CashRegisterRepositoryPort;
import com.erppos.backend.erp.sales.infrastructure.mapper.CashRegisterMapper;
import org.springframework.stereotype.Component;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Component
public class CashRegisterPersistenceAdapter implements CashRegisterRepositoryPort {

    private final CashRegisterSessionJpaRepository repository;
    @PersistenceContext private EntityManager entityManager;

    public CashRegisterPersistenceAdapter(CashRegisterSessionJpaRepository repository) {
        this.repository = repository;
    }

    @Override
    public CashRegisterSession save(CashRegisterSession session) {
        CashRegisterSessionEntity entity;
        if (session.id() == null) {
            entity = CashRegisterMapper.toEntity(session);
        } else {
            entity = repository.findById(session.id()).orElseGet(CashRegisterSessionEntity::new);
            CashRegisterMapper.merge(entity, session);
        }
        return CashRegisterMapper.toDomain(repository.save(entity));
    }

    @Override
    public Optional<CashRegisterSession> findById(Long id) {
        return repository.findById(id).map(CashRegisterMapper::toDomain);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Optional<CashRegisterSession> findByIdForUpdate(Long id) {
        entityManager.createNativeQuery("set local lock_timeout = '3s'").executeUpdate();
        return repository.findByIdForUpdate(id).map(this::refreshLockedSession);
    }

    @Override
    public Optional<CashRegisterSession> findByIdAndOwner(Long id, UUID owner) {
        return repository.findByIdAndOpenedByUserId(id, owner).map(CashRegisterMapper::toDomain);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Optional<CashRegisterSession> findByIdAndOwnerForUpdate(Long id, UUID owner) {
        entityManager.createNativeQuery("set local lock_timeout = '3s'").executeUpdate();
        return repository.findByIdAndOwnerForUpdate(id, owner).map(this::refreshLockedSession);
    }

    private CashRegisterSession refreshLockedSession(CashRegisterSessionEntity entity) {
        // A prior lookup in this transaction must not retain OPEN after a concurrent close.
        entityManager.refresh(entity);
        return CashRegisterMapper.toDomain(entity);
    }

    @Override
    public Optional<CashRegisterSession> findOpenByUserId(UUID userId) {
        return repository.findByOpenedByUserIdAndStatus(userId, CashRegisterStatus.OPEN).map(CashRegisterMapper::toDomain);
    }

    @Override
    public Optional<CashRegisterSession> findLatestByUserId(UUID userId) {
        return repository.findFirstByOpenedByUserIdOrderByOpenedAtDesc(userId).map(CashRegisterMapper::toDomain);
    }

    @Override
    public Instant findFirstSaleAt(Long cashRegisterSessionId) {
        return repository.findFirstSaleAt(cashRegisterSessionId);
    }

    @Override
    public Instant findLastSaleAt(Long cashRegisterSessionId) {
        return repository.findLastSaleAt(cashRegisterSessionId);
    }

    @Override
    public BigDecimal sumSalesTotal(Long cashRegisterSessionId) {
        return repository.sumSalesTotal(cashRegisterSessionId);
    }

    @Override
    public BigDecimal sumSalesCashPaid(Long cashRegisterSessionId) {
        return repository.sumSalesCashPaid(cashRegisterSessionId);
    }

    @Override
    public BigDecimal sumSalesCashChange(Long cashRegisterSessionId) {
        return repository.sumSalesCashChange(cashRegisterSessionId);
    }
}


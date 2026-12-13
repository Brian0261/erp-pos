package com.erppos.backend.erp.sales.application.service;

import com.erppos.backend.erp.sales.application.usecase.CashRegisterUseCase;
import com.erppos.backend.erp.sales.application.usecase.CloseCashRegisterCommand;
import com.erppos.backend.erp.sales.application.usecase.OpenCashRegisterCommand;
import com.erppos.backend.erp.sales.domain.exception.SalesBusinessRuleException;
import com.erppos.backend.erp.sales.domain.exception.SalesConflictException;
import com.erppos.backend.erp.sales.domain.exception.SalesNotFoundException;
import com.erppos.backend.erp.sales.domain.model.CashRegisterSession;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;
import com.erppos.backend.erp.sales.domain.port.CashRegisterRepositoryPort;
import com.erppos.backend.erp.shared.domain.policy.CommercialMoneyPolicy;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Service
public class CashRegisterApplicationService implements CashRegisterUseCase {

    private static final String USER_ALREADY_HAS_OPEN_CASH_REGISTER = "El usuario ya tiene una caja abierta.";
    private static final String CASH_REGISTER_NOT_FOUND = "Cash register session not found";

    private final CashRegisterRepositoryPort cashRegisterRepositoryPort;

    public CashRegisterApplicationService(CashRegisterRepositoryPort cashRegisterRepositoryPort) {
        this.cashRegisterRepositoryPort = cashRegisterRepositoryPort;
    }

    @Override
    @Transactional
    public CashRegisterSession open(OpenCashRegisterCommand command) {
        UUID userId = CashRegisterAccess.requireOperator().getId();
        BigDecimal openingAmount = CommercialMoneyPolicy.nonNegative(command.openingAmount(), "openingAmount", SalesBusinessRuleException::new);
        if (openingAmount == null || openingAmount.compareTo(BigDecimal.ZERO) < 0) {
            throw new SalesBusinessRuleException("openingAmount must be >= 0");
        }

        if (cashRegisterRepositoryPort.findOpenByUserId(userId).isPresent()) {
            throw new SalesConflictException(USER_ALREADY_HAS_OPEN_CASH_REGISTER);
        }

        CashRegisterSession session = new CashRegisterSession(
                null,
                userId,
                Instant.now(),
                null,
                openingAmount,
                null,
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                CashRegisterStatus.OPEN,
                trimToNull(command.notes()),
                null,
                null
        );
        try {
            return cashRegisterRepositoryPort.save(session);
        } catch (DataIntegrityViolationException ex) {
            // Defensive DB-level guarantee for concurrent OPEN attempts by same user.
            throw new SalesConflictException(USER_ALREADY_HAS_OPEN_CASH_REGISTER);
        }
    }

    @Override
    public CashRegisterSession current() {
        UUID userId = CashRegisterAccess.requireOperator().getId();
        return cashRegisterRepositoryPort.findOpenByUserId(userId)
                .orElseThrow(() -> new SalesNotFoundException("No OPEN cash register session for current user"));
    }

    @Override
    @Transactional
    public CashRegisterSession close(Long id, CloseCashRegisterCommand command) {
        UUID userId = CashRegisterAccess.requireOperator().getId();
        BigDecimal counted = CommercialMoneyPolicy.nonNegative(command.countedAmount(), "countedAmount", SalesBusinessRuleException::new);
        if (counted == null || counted.compareTo(BigDecimal.ZERO) < 0) {
            throw new SalesBusinessRuleException("countedAmount must be >= 0");
        }

        CashRegisterSession current = cashRegisterRepositoryPort.findByIdAndOwnerForUpdate(id, userId)
                .orElseThrow(() -> new SalesNotFoundException(CASH_REGISTER_NOT_FOUND));
        if (current.status() != CashRegisterStatus.OPEN) {
            throw new SalesConflictException("Only OPEN cash register sessions can be closed");
        }

        BigDecimal salesTotal = defaultZero(cashRegisterRepositoryPort.sumSalesTotal(current.id()));
        BigDecimal cashSales = defaultZero(cashRegisterRepositoryPort.sumSalesCashPaid(current.id()));
        BigDecimal cashChange = defaultZero(cashRegisterRepositoryPort.sumSalesCashChange(current.id()));
        BigDecimal expectedCash = CommercialMoneyPolicy.nonNegative(defaultZero(current.openingAmount()).add(cashSales).subtract(cashChange),
                "expectedCashAmount", SalesBusinessRuleException::new);
        BigDecimal difference = CommercialMoneyPolicy.exact(counted.subtract(expectedCash), "differenceAmount", SalesBusinessRuleException::new);

        CashRegisterSession closed = new CashRegisterSession(
                current.id(),
                current.openedByUserId(),
                current.openedAt(),
                Instant.now(),
                current.openingAmount(),
                counted,
                expectedCash,
                difference,
                CashRegisterStatus.CLOSED,
                trimToNull(command.notes()) == null ? current.notes() : trimToNull(command.notes()),
                current.createdAt(),
                current.updatedAt()
        );
        return cashRegisterRepositoryPort.save(closed);
    }

    @Override
    public CashRegisterSession getById(Long id) {
        var actor = CashRegisterAccess.requireOperator();
        Optional<CashRegisterSession> session = CashRegisterAccess.canReadAcrossOwners(actor)
                ? cashRegisterRepositoryPort.findById(id)
                : cashRegisterRepositoryPort.findByIdAndOwner(id, actor.getId());
        return session.orElseThrow(() -> new SalesNotFoundException(CASH_REGISTER_NOT_FOUND));
    }

    private BigDecimal defaultZero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}


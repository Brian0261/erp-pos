package com.erppos.backend.erp.sales.application.service;

import com.erppos.backend.erp.sales.application.usecase.AdministrativeCloseCashRegisterCommand;
import com.erppos.backend.erp.sales.application.usecase.CashRegisterUseCase;
import com.erppos.backend.erp.sales.application.usecase.CloseCashRegisterCommand;
import com.erppos.backend.erp.sales.application.usecase.OpenCashRegisterCommand;
import com.erppos.backend.erp.sales.domain.exception.CashCloseConflictException;
import com.erppos.backend.erp.sales.domain.exception.SalesBusinessRuleException;
import com.erppos.backend.erp.sales.domain.exception.SalesConflictException;
import com.erppos.backend.erp.sales.domain.exception.SalesNotFoundException;
import com.erppos.backend.erp.sales.domain.model.CashCloseMode;
import com.erppos.backend.erp.sales.domain.model.CashRegisterSession;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;
import com.erppos.backend.erp.sales.domain.port.CashRegisterRepositoryPort;
import com.erppos.backend.erp.shared.domain.policy.CommercialMoneyPolicy;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.dao.QueryTimeoutException;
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
    private static final int MIN_REASON = 10;
    private static final int MAX_REASON = 400;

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

        return cashRegisterRepositoryPort.save(closeLocked(current, counted,
                trimToNull(command.notes()) == null ? current.notes() : trimToNull(command.notes()),
                userId, CashCloseMode.OWNER, null));
    }

    /**
     * W1 (COMM-RECOVERY-2, DP-1 B): exceptional close of another user's OPEN cash by an ADMIN without CAJERO.
     *
     * <p>Authorization by actor, operation and resource: role first (a SUPERVISOR or a CAJERO is rejected before any
     * lookup or lock), then the session is locked, never the operator's own cash. Expected cash is calculated here, inside the
     * transaction and under the cash row lock, with the same calculation as the ordinary close, so any checkout or void
     * that committed first is included and any that arrives later finds the session CLOSED. Only the cash row is locked
     * (no operation advisory lock), which preserves the global lock order operation -> cash -> sale. The physical count
     * and the confirmation dialog happen outside any transaction. There is no automatic retry: the single OPEN -> CLOSED
     * transition is decided by the row lock.</p>
     */
    @Override
    @Transactional(timeout = 15)
    public CashRegisterSession closeAdministratively(Long id, AdministrativeCloseCashRegisterCommand command) {
        UUID actorId = CashRegisterAccess.requireAdministrativeCloser().getId();
        BigDecimal counted = CommercialMoneyPolicy.nonNegative(command.countedAmount(), "countedAmount", SalesBusinessRuleException::new);
        if (counted == null || counted.compareTo(BigDecimal.ZERO) < 0) {
            throw new SalesBusinessRuleException("countedAmount must be >= 0");
        }
        String reason = trimToNull(command.reason());
        if (reason == null || reason.length() < MIN_REASON || reason.length() > MAX_REASON) {
            throw new SalesBusinessRuleException("reason must have " + MIN_REASON + " to " + MAX_REASON + " characters");
        }

        CashRegisterSession current;
        try {
            current = cashRegisterRepositoryPort.findByIdForUpdate(id)
                    .orElseThrow(() -> new SalesNotFoundException(CASH_REGISTER_NOT_FOUND));
        } catch (PessimisticLockingFailureException | QueryTimeoutException ex) {
            throw new CashCloseConflictException(CashCloseConflictException.BUSY,
                    "The cash register is busy and no close was applied. Check its state before deciding.");
        }
        if (current.status() != CashRegisterStatus.OPEN) {
            throw new CashCloseConflictException(CashCloseConflictException.ALREADY_CLOSED, "The cash register session is already closed");
        }
        if (actorId.equals(current.openedByUserId())) {
            throw new CashCloseConflictException(CashCloseConflictException.OWNER_CLOSE_REQUIRED,
                    "Your own cash register must be closed with the ordinary close");
        }
        return cashRegisterRepositoryPort.save(closeLocked(current, counted, current.notes(), actorId, CashCloseMode.ADMINISTRATIVE, reason));
    }

    /** The single close calculation, shared by the ordinary and the administrative close. Caller holds the cash row lock. */
    private CashRegisterSession closeLocked(CashRegisterSession current, BigDecimal counted, String notes,
                                            UUID closedBy, CashCloseMode mode, String reason) {
        BigDecimal salesTotal = defaultZero(cashRegisterRepositoryPort.sumSalesTotal(current.id()));
        BigDecimal cashSales = defaultZero(cashRegisterRepositoryPort.sumSalesCashPaid(current.id()));
        BigDecimal cashChange = defaultZero(cashRegisterRepositoryPort.sumSalesCashChange(current.id()));
        BigDecimal expectedCash = CommercialMoneyPolicy.nonNegative(defaultZero(current.openingAmount()).add(cashSales).subtract(cashChange),
                "expectedCashAmount", SalesBusinessRuleException::new);
        BigDecimal difference = CommercialMoneyPolicy.exact(counted.subtract(expectedCash), "differenceAmount", SalesBusinessRuleException::new);
        return new CashRegisterSession(
                current.id(),
                current.openedByUserId(),
                current.openedAt(),
                Instant.now(),
                current.openingAmount(),
                counted,
                expectedCash,
                difference,
                CashRegisterStatus.CLOSED,
                notes,
                current.createdAt(),
                current.updatedAt(),
                closedBy,
                mode,
                reason
        );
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


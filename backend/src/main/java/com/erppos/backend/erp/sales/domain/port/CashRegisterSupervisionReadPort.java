package com.erppos.backend.erp.sales.domain.port;

import com.erppos.backend.erp.sales.domain.model.CashCloseMode;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Read-only supervision of cash sessions (COMM-RECOVERY-2 R0/R1). Presentation data only: no snapshots, customer
 * identity or payment references. Never an authorization identity.
 */
public interface CashRegisterSupervisionReadPort {

    /** One page of sessions, newest first ({@code opened_at desc, id desc}). */
    Page<Session> listSessions(CashRegisterStatus status, int page, int size);

    /** Operations attributable to the session, newest first. Empty when the session does not exist. */
    Page<Operation> listOperations(Long cashRegisterSessionId, String state, int page, int size);

    boolean exists(Long cashRegisterSessionId);

    record Page<T>(List<T> items, int page, int size, long totalItems, int totalPages) {
        public static <T> Page<T> of(List<T> items, int page, int size, long total) {
            return new Page<>(items, page, size, total, size <= 0 ? 0 : (int) Math.ceil(total / (double) size));
        }
    }

    /**
     * Session summary. {@code closeMode == null} on a CLOSED session means closed before V34 (authorship unknown).
     * {@code expectedCashEstimate} is informative and only present while OPEN (opening + cash received - change of the
     * COMPLETED sales right now): the definitive figure is calculated again under the cash row lock when closing.
     */
    record Session(Long id, UUID openedByUserId, String openedByUsername, Instant openedAt, Instant closedAt,
                   BigDecimal openingAmount, BigDecimal countedAmount, BigDecimal expectedCashAmount,
                   BigDecimal differenceAmount, CashRegisterStatus status, CashCloseMode closeMode, UUID closedByUserId,
                   String closedByUsername, long preparedOperations, BigDecimal expectedCashEstimate) {}

    /**
     * Durable operation bound to the session. {@code state} is PREPARED, COMPLETED or CANCELLED; a COMPLETED operation
     * without {@code saleId} is a RESULT_UNAVAILABLE case. {@code preparedTotal} only for PREPARED.
     */
    record Operation(UUID operationId, int protocolVersion, String origin, String state, Long saleId, String saleNumber,
                     Long quoteId, String receiptType, String documentStatus, BigDecimal preparedTotal,
                     Instant createdAt, Instant updatedAt) {}
}

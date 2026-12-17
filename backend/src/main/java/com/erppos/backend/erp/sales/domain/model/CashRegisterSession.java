package com.erppos.backend.erp.sales.domain.model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record CashRegisterSession(
        Long id,
        UUID openedByUserId,
        Instant openedAt,
        Instant closedAt,
        BigDecimal openingAmount,
        BigDecimal countedAmount,
        BigDecimal expectedCashAmount,
        BigDecimal differenceAmount,
        CashRegisterStatus status,
        String notes,
        Instant createdAt,
        Instant updatedAt,
        /** V34 attribution: null for OPEN sessions and for sessions closed before the attribution existed. */
        UUID closedByUserId,
        CashCloseMode closeMode,
        String closeReason
) {
    /** Session without close attribution (open, or closed before V34). */
    public CashRegisterSession(Long id, UUID openedByUserId, Instant openedAt, Instant closedAt, BigDecimal openingAmount,
                               BigDecimal countedAmount, BigDecimal expectedCashAmount, BigDecimal differenceAmount,
                               CashRegisterStatus status, String notes, Instant createdAt, Instant updatedAt) {
        this(id, openedByUserId, openedAt, closedAt, openingAmount, countedAmount, expectedCashAmount, differenceAmount,
                status, notes, createdAt, updatedAt, null, null, null);
    }
}

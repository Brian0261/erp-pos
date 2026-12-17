package com.erppos.backend.erp.sales.adapter.dto;

import com.erppos.backend.erp.sales.domain.model.CashCloseMode;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record CashRegisterResponse(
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
        /** OWNER or ADMINISTRATIVE; null while OPEN and for sessions closed before attribution existed. */
        CashCloseMode closeMode,
        /** Visible to supervision readers, and to the owner only for their own ordinary close. */
        UUID closedByUserId,
        /** Only for ADMIN/SUPERVISOR without CAJERO; never shown to the owner of the session. */
        String closeReason
) {
}


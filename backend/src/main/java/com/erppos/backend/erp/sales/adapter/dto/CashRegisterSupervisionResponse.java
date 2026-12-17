package com.erppos.backend.erp.sales.adapter.dto;

import com.erppos.backend.erp.sales.domain.model.CashCloseMode;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;
import com.erppos.backend.erp.sales.domain.port.CashRegisterSupervisionReadPort;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/**
 * R0 item. {@code closeMode == null} with status CLOSED means closed before attribution existed (authorship unknown).
 * {@code preparedOperations} and {@code expectedCashEstimate} (OPEN sessions only) are informational and may change at any
 * moment; neither proves the absence of in-flight work. The definitive expected cash is calculated when the cash is closed.
 * The administrative close reason is intentionally not part of the list.
 */
public record CashRegisterSupervisionResponse(
        Long id,
        UUID openedByUserId,
        String openedByUsername,
        Instant openedAt,
        Instant closedAt,
        BigDecimal openingAmount,
        BigDecimal countedAmount,
        BigDecimal expectedCashAmount,
        BigDecimal differenceAmount,
        CashRegisterStatus status,
        CashCloseMode closeMode,
        UUID closedByUserId,
        String closedByUsername,
        long preparedOperations,
        BigDecimal expectedCashEstimate
) {
    public static CashRegisterSupervisionResponse from(CashRegisterSupervisionReadPort.Session s) {
        return new CashRegisterSupervisionResponse(s.id(), s.openedByUserId(), s.openedByUsername(), s.openedAt(), s.closedAt(),
                s.openingAmount(), s.countedAmount(), s.expectedCashAmount(), s.differenceAmount(), s.status(), s.closeMode(),
                s.closedByUserId(), s.closedByUsername(), s.preparedOperations(), s.expectedCashEstimate());
    }
}

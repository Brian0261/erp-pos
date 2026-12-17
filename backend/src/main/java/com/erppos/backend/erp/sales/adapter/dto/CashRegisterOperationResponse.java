package com.erppos.backend.erp.sales.adapter.dto;

import com.erppos.backend.erp.sales.domain.port.CashRegisterSupervisionReadPort;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/**
 * R1 item: presentation data of a durable operation bound to a cash session. No command/quote/receipt snapshots, no
 * customer identity, no payment references. {@code state = COMPLETED} with a null {@code saleId} is a result that is no
 * longer retrievable (RESULT_UNAVAILABLE).
 */
public record CashRegisterOperationResponse(
        UUID operationId,
        int protocolVersion,
        String origin,
        String state,
        Long saleId,
        String saleNumber,
        Long quoteId,
        String receiptType,
        String documentStatus,
        BigDecimal preparedTotal,
        Instant createdAt,
        Instant updatedAt
) {
    public static CashRegisterOperationResponse from(CashRegisterSupervisionReadPort.Operation o) {
        return new CashRegisterOperationResponse(o.operationId(), o.protocolVersion(), o.origin(), o.state(), o.saleId(),
                o.saleNumber(), o.quoteId(), o.receiptType(), o.documentStatus(), o.preparedTotal(), o.createdAt(), o.updatedAt());
    }
}

package com.erppos.backend.erp.sales.application.usecase;

import com.erppos.backend.erp.sales.domain.port.CashRegisterSupervisionReadPort;

/** Read-only supervision (R0 list, R1 operations of a selected session) for ADMIN/SUPERVISOR without CAJERO. */
public interface CashRegisterSupervisionUseCase {
    CashRegisterSupervisionReadPort.Page<CashRegisterSupervisionReadPort.Session> listSessions(String status, int page, int size);

    CashRegisterSupervisionReadPort.Page<CashRegisterSupervisionReadPort.Operation> listOperations(Long cashRegisterSessionId, String state, int page, int size);
}

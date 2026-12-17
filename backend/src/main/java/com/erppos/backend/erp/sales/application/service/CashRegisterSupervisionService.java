package com.erppos.backend.erp.sales.application.service;

import com.erppos.backend.erp.sales.application.usecase.CashRegisterSupervisionUseCase;
import com.erppos.backend.erp.sales.domain.exception.SalesBusinessRuleException;
import com.erppos.backend.erp.sales.domain.exception.SalesNotFoundException;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;
import com.erppos.backend.erp.sales.domain.port.CashRegisterSupervisionReadPort;
import org.springframework.stereotype.Service;

import java.util.Set;

@Service
public class CashRegisterSupervisionService implements CashRegisterSupervisionUseCase {
    private static final Set<String> OPERATION_STATES = Set.of("PREPARED", "COMPLETED", "CANCELLED");
    private static final int MAX_PAGE = 100_000;
    private static final int MAX_SIZE = 100;

    private final CashRegisterSupervisionReadPort reads;

    public CashRegisterSupervisionService(CashRegisterSupervisionReadPort reads) {
        this.reads = reads;
    }

    @Override
    public CashRegisterSupervisionReadPort.Page<CashRegisterSupervisionReadPort.Session> listSessions(String status, int page, int size) {
        CashRegisterAccess.requireSupervisionReader();
        validatePage(page, size);
        CashRegisterStatus filter = null;
        if (status != null) {
            filter = switch (status) {
                case "OPEN" -> CashRegisterStatus.OPEN;
                case "CLOSED" -> CashRegisterStatus.CLOSED;
                default -> throw new SalesBusinessRuleException("status must be OPEN or CLOSED");
            };
        }
        return reads.listSessions(filter, page, size);
    }

    @Override
    public CashRegisterSupervisionReadPort.Page<CashRegisterSupervisionReadPort.Operation> listOperations(Long cashRegisterSessionId, String state, int page, int size) {
        CashRegisterAccess.requireSupervisionReader();
        validatePage(page, size);
        if (state != null && !OPERATION_STATES.contains(state)) {
            throw new SalesBusinessRuleException("state must be PREPARED, COMPLETED or CANCELLED");
        }
        if (cashRegisterSessionId == null || !reads.exists(cashRegisterSessionId)) {
            throw new SalesNotFoundException("Cash register session not found");
        }
        return reads.listOperations(cashRegisterSessionId, state, page, size);
    }

    private static void validatePage(int page, int size) {
        if (page < 0 || page > MAX_PAGE || size < 1 || size > MAX_SIZE) {
            throw new SalesBusinessRuleException("page must be 0.." + MAX_PAGE + " and size 1.." + MAX_SIZE);
        }
    }
}

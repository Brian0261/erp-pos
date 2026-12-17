package com.erppos.backend.erp.sales.application.usecase;

import com.erppos.backend.erp.sales.domain.model.CashRegisterSession;

public interface CashRegisterUseCase {
    CashRegisterSession open(OpenCashRegisterCommand command);
    CashRegisterSession current();
    CashRegisterSession close(Long id, CloseCashRegisterCommand command);
    /** W1: exceptional close of another user's OPEN session by an ADMIN without CAJERO. */
    CashRegisterSession closeAdministratively(Long id, AdministrativeCloseCashRegisterCommand command);
    CashRegisterSession getById(Long id);
}


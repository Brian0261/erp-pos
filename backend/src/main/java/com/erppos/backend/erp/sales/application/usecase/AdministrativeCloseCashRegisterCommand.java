package com.erppos.backend.erp.sales.application.usecase;

import java.math.BigDecimal;

/** Administrative (exceptional) close of another user's cash session: physical count plus a mandatory reason. */
public record AdministrativeCloseCashRegisterCommand(
        BigDecimal countedAmount,
        String reason
) {
}

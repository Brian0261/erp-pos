package com.erppos.backend.erp.sales.domain.model;

/** How a cash session was closed. {@code null} on a CLOSED session means "closed before V34, authorship unknown". */
public enum CashCloseMode {
    OWNER,
    ADMINISTRATIVE
}

package com.erppos.backend.erp.sales.domain.exception;

/** A cash close that is definitively not applied, with a stable machine-readable code. */
public class CashCloseConflictException extends SalesConflictException {
    public static final String OWNER_CLOSE_REQUIRED = "CASH_REGISTER_OWNER_CLOSE_REQUIRED";
    public static final String ALREADY_CLOSED = "CASH_REGISTER_ALREADY_CLOSED";
    public static final String BUSY = "CASH_REGISTER_BUSY";

    private final String code;

    public CashCloseConflictException(String code, String message) {
        super(message);
        this.code = code;
    }

    public String code() {
        return code;
    }
}

package com.erppos.backend.erp.billing.domain.exception;

/** Rechazo determinista previo a cualquier efecto fiscal: la emision integrada esta deshabilitada en este despliegue. */
public class FiscalIssuanceDisabledException extends BillingConflictException {
    public static final String CODE = "FISCAL_ISSUANCE_DISABLED";
    public static final String MESSAGE =
            "La emisión electrónica integrada está deshabilitada en este despliegue. Emite el comprobante en SUNAT Operaciones en Línea.";

    public FiscalIssuanceDisabledException() {
        super(MESSAGE);
    }

    public String code() {
        return CODE;
    }
}

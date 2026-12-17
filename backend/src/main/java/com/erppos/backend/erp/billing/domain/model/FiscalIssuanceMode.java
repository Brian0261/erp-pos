package com.erppos.backend.erp.billing.domain.model;

/**
 * Capacidad efectiva de emision fiscal integrada del despliegue (COMM-RECOVERY-2 B1).
 * SIMULATION: simulacion local/QA (proveedor mock, firma NOOP). DISABLED: ninguna emision integrada.
 */
public enum FiscalIssuanceMode {
    SIMULATION,
    DISABLED
}

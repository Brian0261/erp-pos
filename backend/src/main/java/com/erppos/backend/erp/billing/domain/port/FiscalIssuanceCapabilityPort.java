package com.erppos.backend.erp.billing.domain.port;

import com.erppos.backend.erp.billing.domain.model.FiscalIssuanceMode;

/** Lectura de la capacidad de emision fiscal integrada. Otros modulos dependen de este puerto, no de la politica. */
public interface FiscalIssuanceCapabilityPort {
    FiscalIssuanceMode mode();

    default boolean enabled() {
        return mode() == FiscalIssuanceMode.SIMULATION;
    }
}

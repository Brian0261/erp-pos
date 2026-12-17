package com.erppos.backend.erp.billing.adapter.dto;

import com.erppos.backend.erp.billing.domain.model.FiscalIssuanceMode;

/** Capacidad efectiva de emision fiscal integrada del despliegue. Sin datos de configuracion. */
public record FiscalIssuanceStatusResponse(FiscalIssuanceMode mode) {
}

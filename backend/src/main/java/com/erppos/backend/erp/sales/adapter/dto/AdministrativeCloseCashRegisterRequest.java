package com.erppos.backend.erp.sales.adapter.dto;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;

public record AdministrativeCloseCashRegisterRequest(
        @NotNull(message = "countedAmount is required")
        @DecimalMin(value = "0.0", inclusive = true, message = "countedAmount must be >= 0")
        BigDecimal countedAmount,
        @NotNull(message = "reason is required")
        @Size(min = 10, max = 400, message = "reason must have 10 to 400 characters")
        String reason
) {
}

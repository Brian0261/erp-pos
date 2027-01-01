package com.erppos.backend.erp.catalog.domain.model;
import java.math.BigDecimal;
import java.time.Instant;
public record Product(
        Long id,
        String sku,
        String barcode,
        String name,
        String description,
        Long categoryId,
        Long unitId,
        BigDecimal salePrice,
        boolean active,
        Instant createdAt,
        Instant updatedAt,
        String createdBy,
        String updatedBy
) {
    /** Longitudes de las columnas de catalogo (V3), comunes al alta manual y a la importacion. */
    public static final int SKU_MAX_LENGTH = 60;
    public static final int BARCODE_MAX_LENGTH = 50;
    public static final int NAME_MAX_LENGTH = 180;
    public static final int DESCRIPTION_MAX_LENGTH = 500;
}

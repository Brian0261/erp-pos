package com.erppos.backend.erp.catalog.application.usecase;
import java.math.BigDecimal;
public record CreateProductCommand(
        String sku,
        String barcode,
        String name,
        String description,
        Long categoryId,
        Long unitId,
        BigDecimal salePrice,
        boolean active
) {
    /** Alta sin estado explicito (alta manual): el producto nace activo. */
    public CreateProductCommand(String sku, String barcode, String name, String description, Long categoryId, Long unitId, BigDecimal salePrice) {
        this(sku, barcode, name, description, categoryId, unitId, salePrice, true);
    }
}

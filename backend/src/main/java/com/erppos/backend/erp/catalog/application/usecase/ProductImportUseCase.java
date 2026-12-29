package com.erppos.backend.erp.catalog.application.usecase;

import java.util.List;
import java.util.Map;

public interface ProductImportUseCase {
    byte[] downloadTemplate();

    PreviewResult preview(String originalFilename, byte[] content);

    ConfirmResult confirm(ConfirmCommand command);

    ConfirmResult confirmFile(String originalFilename, byte[] content);

    /** {@code cellProblems}: columna y motivo de cada celda sin un valor literal utilizable; si hay alguna, la fila se rechaza. */
    record ParsedRow(
            int rowNumber,
            String sku,
            String barcode,
            String name,
            String description,
            String category,
            String unit,
            String salePrice,
            String active,
            Map<String, String> cellProblems
    ) {
        /** Fila sin celdas que interpretar: la confirmacion JSON solo trae valores literales. */
        public ParsedRow(int rowNumber, String sku, String barcode, String name, String description,
                         String category, String unit, String salePrice, String active) {
            this(rowNumber, sku, barcode, name, description, category, unit, salePrice, active, Map.of());
        }
    }

    record ImportRowCommand(
            int rowNumber,
            String sku,
            String barcode,
            String name,
            String description,
            String category,
            String unit,
            String salePrice,
            String active
    ) {
    }

    record ConfirmCommand(List<ImportRowCommand> rows) {
    }

    record PreviewRow(
            int rowNumber,
            String sku,
            String barcode,
            String name,
            String description,
            String category,
            String unit,
            String salePrice,
            String active,
            boolean valid,
            List<String> errors
    ) {
    }

    record PreviewResult(int totalRows, int validRows, int invalidRows, List<PreviewRow> rows) {
    }

    record ConfirmRowResult(int rowNumber, String sku, boolean created, Long productId, List<String> errors) {
    }

    record ConfirmResult(int totalRows, int createdRows, int rejectedRows, List<ConfirmRowResult> rows) {
    }
}

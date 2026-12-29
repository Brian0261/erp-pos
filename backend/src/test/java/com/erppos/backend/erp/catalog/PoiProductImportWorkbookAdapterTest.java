package com.erppos.backend.erp.catalog;

import com.erppos.backend.erp.catalog.application.usecase.ProductImportUseCase;
import com.erppos.backend.erp.catalog.infrastructure.imports.PoiProductImportWorkbookAdapter;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.FormulaError;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/** Lectura con los tipos de celda reales de Excel: solo los valores literales son utilizables. */
class PoiProductImportWorkbookAdapterTest {
    private static final int BARCODE = 1;
    private static final int ACTIVE = 7;
    private static final List<String> COLUMNS = List.of("sku", "barcode", "name", "description", "category", "unit", "salePrice", "active");

    private final PoiProductImportWorkbookAdapter adapter = new PoiProductImportWorkbookAdapter();

    @Test
    void readsBooleanNumericAndTextStates() throws Exception {
        assertEquals("true", active(cell -> cell.setCellValue(true)));
        assertEquals("false", active(cell -> cell.setCellValue(false)));
        assertEquals("1", active(cell -> cell.setCellValue(1d)));
        assertEquals("0", active(cell -> cell.setCellValue(0d)));
        assertEquals("inactivo", active(cell -> cell.setCellValue("inactivo")));
    }

    /** Antes se aceptaba el resultado guardado de la formula; ahora la celda rechaza la fila en las ocho columnas. */
    @Test
    void marksAFormulaInEveryColumnWithoutUsingItsCachedResult() throws Exception {
        for (int column = 0; column < COLUMNS.size(); column++) {
            ProductImportUseCase.ParsedRow row = parse(column, formula("1=2"));

            assertEquals(Map.of(COLUMNS.get(column), "contains a formula"), row.cellProblems());
        }
        assertEquals("=1=2", active(formula("1=2")));
    }

    @Test
    void marksEveryCellOfAMergedRangeAndSkipsRowsThatHaveNothingElse() throws Exception {
        List<ProductImportUseCase.ParsedRow> rows = adapter.parse(workbook(ACTIVE, cell -> {
            cell.setCellValue("inactivo");
            Row second = cell.getSheet().createRow(2);
            second.createCell(0).setCellValue("QA-2");
            cell.getSheet().addMergedRegion(new CellRangeAddress(1, 4, ACTIVE, ACTIVE));
        }));

        assertEquals(List.of(2, 3), rows.stream().map(ProductImportUseCase.ParsedRow::rowNumber).toList());
        assertEquals(Map.of("active", "is part of merged cells"), rows.get(0).cellProblems());
        assertEquals(Map.of("active", "is part of merged cells"), rows.get(1).cellProblems());
    }

    @Test
    void keepsARowThatOnlyHasErrorsOrFormulas() throws Exception {
        List<ProductImportUseCase.ParsedRow> rows = adapter.parse(workbook(ACTIVE, cell -> {
            cell.getSheet().createRow(2).createCell(0).setCellErrorValue(FormulaError.REF.getCode());
            cell.getSheet().createRow(3).createCell(2).setCellFormula("\"\"");
        }));

        assertEquals(List.of(2, 3, 4), rows.stream().map(ProductImportUseCase.ParsedRow::rowNumber).toList());
    }

    @Test
    void keepsNumericIdentifiersAsStoredByExcelAndOffersTextColumnsInTheTemplate() throws Exception {
        assertEquals("7750123456789", parse(BARCODE, cell -> cell.setCellValue(7750123456789d)).barcode());
        assertEquals("000123", parse(BARCODE, cell -> cell.setCellValue("000123")).barcode());
        try (Workbook template = new XSSFWorkbook(new ByteArrayInputStream(adapter.createTemplate()))) {
            assertEquals("@", template.getSheetAt(0).getColumnStyle(0).getDataFormatString());
            assertEquals("@", template.getSheetAt(0).getColumnStyle(BARCODE).getDataFormatString());
        }
    }

    @Test
    void readsAnEmptyStateAsEmpty() throws Exception {
        assertEquals("", active(Cell::setBlank));
        assertEquals("", active(cell -> cell.getRow().removeCell(cell)));
    }

    @Test
    void keepsAnExcelErrorInActiveAsTextInsteadOfEmpty() throws Exception {
        assertEquals("#N/A", active(cell -> cell.setCellErrorValue(FormulaError.NA.getCode())));
        assertEquals("#REF!", active(cell -> cell.setCellErrorValue(FormulaError.REF.getCode())));
        assertEquals("=NA()", active(formula("NA()")));
        assertEquals("=1/0", active(formula("1/0")));
    }

    @Test
    void neverReadsAnErrorWithoutDetailOrUnknownToPoiAsEmpty() throws Exception {
        Consumer<Cell> error = cell -> cell.setCellErrorValue(FormulaError.NA.getCode());
        assertEquals("#ERROR!", active(error.andThen(cell -> ((XSSFCell) cell).getCTCell().unsetV())));
        assertEquals("#SPILL!", active(error.andThen(cell -> ((XSSFCell) cell).getCTCell().setV("#SPILL!"))));
    }

    @Test
    void marksAnErrorInAnyOtherColumnInsteadOfReadingItAsEmpty() throws Exception {
        ProductImportUseCase.ParsedRow row = parse(BARCODE, cell -> cell.setCellErrorValue(FormulaError.NA.getCode()));

        assertEquals("#N/A", row.barcode());
        assertEquals(Map.of("barcode", "contains an Excel error"), row.cellProblems());
    }

    @Test
    void rejectsAFileWithoutTheActiveColumn() {
        assertThrows(ResponseStatusException.class, () -> adapter.parse(workbook(ACTIVE, cell -> {
            cell.setCellValue("true");
            Row header = cell.getSheet().getRow(0);
            header.removeCell(header.getCell(ACTIVE));
        })));
    }

    private String active(Consumer<Cell> content) throws Exception {
        return parse(ACTIVE, content).active();
    }

    private ProductImportUseCase.ParsedRow parse(int column, Consumer<Cell> content) throws Exception {
        List<ProductImportUseCase.ParsedRow> rows = adapter.parse(workbook(column, content));
        assertEquals(1, rows.size());
        return rows.get(0);
    }

    private byte[] workbook(int column, Consumer<Cell> content) throws Exception {
        try (Workbook workbook = new XSSFWorkbook(new ByteArrayInputStream(adapter.createTemplate()));
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            Row row = workbook.getSheetAt(0).createRow(1);
            String[] values = {"QA-1", "", "Synthetic", "", "Utiles", "UND", "1.00", "true"};
            for (int index = 0; index < values.length; index++) {
                row.createCell(index).setCellValue(values[index]);
            }
            content.accept(row.getCell(column));
            workbook.write(output);
            return output.toByteArray();
        }
    }

    private static Consumer<Cell> formula(String formula) {
        return cell -> {
            cell.setCellFormula(formula);
            cell.getSheet().getWorkbook().getCreationHelper().createFormulaEvaluator().evaluateFormulaCell(cell);
        };
    }
}

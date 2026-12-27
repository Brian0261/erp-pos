package com.erppos.backend.erp.catalog;

import com.erppos.backend.erp.catalog.application.usecase.ProductImportUseCase;
import com.erppos.backend.erp.catalog.infrastructure.imports.PoiProductImportWorkbookAdapter;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.FormulaError;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/** H-42: lectura de la columna {@code active} con los tipos de celda reales de Excel. */
class PoiProductImportWorkbookAdapterTest {
    private static final int BARCODE = 1;
    private static final int ACTIVE = 7;

    private final PoiProductImportWorkbookAdapter adapter = new PoiProductImportWorkbookAdapter();

    @Test
    void readsBooleanNumericTextAndFormulaStates() throws Exception {
        assertEquals("true", active(cell -> cell.setCellValue(true)));
        assertEquals("false", active(cell -> cell.setCellValue(false)));
        assertEquals("1", active(cell -> cell.setCellValue(1d)));
        assertEquals("0", active(cell -> cell.setCellValue(0d)));
        assertEquals("inactivo", active(cell -> cell.setCellValue("inactivo")));
        assertEquals("false", active(formula("1=2")));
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
        assertEquals("#N/A", active(formula("NA()")));
        assertEquals("#DIV/0!", active(formula("1/0")));
    }

    @Test
    void neverReadsAnErrorWithoutDetailOrUnknownToPoiAsEmpty() throws Exception {
        Consumer<Cell> error = cell -> cell.setCellErrorValue(FormulaError.NA.getCode());
        assertEquals("#ERROR!", active(error.andThen(cell -> ((XSSFCell) cell).getCTCell().unsetV())));
        assertEquals("#SPILL!", active(error.andThen(cell -> ((XSSFCell) cell).getCTCell().setV("#SPILL!"))));
    }

    @Test
    void keepsReadingErrorsInOtherColumnsAsEmpty() throws Exception {
        ProductImportUseCase.ParsedRow row = parse(BARCODE, cell -> cell.setCellErrorValue(FormulaError.NA.getCode()));

        assertEquals("", row.barcode());
        assertEquals("true", row.active());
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

package com.erppos.backend.erp.catalog.infrastructure.imports;

import com.erppos.backend.erp.catalog.application.port.ProductImportWorkbookPort;
import com.erppos.backend.erp.catalog.application.usecase.ProductImportUseCase;
import org.apache.poi.UnsupportedFileFormatException;
import org.apache.poi.ooxml.POIXMLException;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

@Component
public class PoiProductImportWorkbookAdapter implements ProductImportWorkbookPort {
    private static final List<String> HEADERS = List.of("sku", "barcode", "name", "description", "category", "unit", "salePrice", "active");
    private static final List<String> NORMALIZED_HEADERS = HEADERS.stream().map(header -> header.toLowerCase(Locale.ROOT)).toList();

    // Texto fijo de un formato ("...", \x, _x, *x, [...]): un % o unas letras de fecha ahí solo se muestran.
    // [h], [m] y [s] se conservan porque son horas transcurridas.
    private static final Pattern FORMAT_LITERALS = Pattern.compile("\"[^\"]*\"|\\\\.|[_*].|\\[(?![hHmMsS]+])[^\\]]*]");

    /** Valor literal de una celda, o el motivo por el que no lo tiene; el texto solo sirve para mostrarla. */
    private record ImportCell(String text, String problem) {
        static final ImportCell EMPTY = new ImportCell("", null);

        boolean isBlank() {
            return problem == null && text.isBlank();
        }
    }

    @Override
    public byte[] createTemplate() {
        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream outputStream = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("products");
            Row header = sheet.createRow(0);
            for (int index = 0; index < HEADERS.size(); index++) {
                header.createCell(index).setCellValue(HEADERS.get(index));
                sheet.setColumnWidth(index, 20 * 256);
            }
            // SKU y codigo de barras como texto: Excel no debe quitar ceros iniciales ni redondear codigos largos.
            CellStyle textStyle = workbook.createCellStyle();
            textStyle.setDataFormat(workbook.createDataFormat().getFormat("@"));
            sheet.setDefaultColumnStyle(HEADERS.indexOf("sku"), textStyle);
            sheet.setDefaultColumnStyle(HEADERS.indexOf("barcode"), textStyle);
            workbook.write(outputStream);
            return outputStream.toByteArray();
        } catch (IOException ex) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Could not generate import template");
        }
    }

    @Override
    public List<ProductImportUseCase.ParsedRow> parse(byte[] content) {
        try (Workbook workbook = new XSSFWorkbook(new ByteArrayInputStream(content))) {
            Sheet sheet = workbook.getNumberOfSheets() == 0 ? null : workbook.getSheetAt(0);
            if (sheet == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Excel file has no sheets");
            }
            requireHeader(sheet.getRow(0));
            List<CellRangeAddress> mergedRanges = sheet.getMergedRegions();
            List<ProductImportUseCase.ParsedRow> rows = new ArrayList<>();
            for (int rowIndex = 1; rowIndex <= sheet.getLastRowNum(); rowIndex++) {
                Row row = sheet.getRow(rowIndex);
                if (row == null) {
                    continue;
                }
                ImportCell[] cells = new ImportCell[HEADERS.size()];
                Arrays.setAll(cells, column -> readCell(row, column));
                if (Arrays.stream(cells).allMatch(ImportCell::isBlank)) {
                    continue;
                }
                rows.add(toParsedRow(rowIndex, cells, mergedRanges));
            }
            return rows;
        } catch (ResponseStatusException ex) {
            throw ex;
        } catch (IOException | UnsupportedFileFormatException | POIXMLException ex) {
            // Con contraseña, .xls renombrado o contenido ajeno, POI lo declara ilegible con excepciones no verificadas.
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid .xlsx file");
        }
    }

    private ProductImportUseCase.ParsedRow toParsedRow(int rowIndex, ImportCell[] cells, List<CellRangeAddress> mergedRanges) {
        List<CellRangeAddress> mergedInRow = mergedRanges.stream()
                .filter(range -> range.getFirstRow() <= rowIndex && rowIndex <= range.getLastRow())
                .toList();
        Map<String, String> problems = new LinkedHashMap<>();
        for (int column = 0; column < cells.length; column++) {
            int current = column;
            if (cells[column].problem() != null) {
                problems.put(HEADERS.get(column), cells[column].problem());
            } else if (mergedInRow.stream().anyMatch(range -> range.isInRange(rowIndex, current))) {
                problems.put(HEADERS.get(column), "is part of merged cells");
            }
        }
        return new ProductImportUseCase.ParsedRow(
                rowIndex + 1,
                cells[0].text(),
                cells[1].text(),
                cells[2].text(),
                cells[3].text(),
                cells[4].text(),
                cells[5].text(),
                cells[6].text(),
                cells[7].text(),
                Collections.unmodifiableMap(problems)
        );
    }

    private void requireHeader(Row headerRow) {
        if (headerRow == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Template header is missing");
        }
        for (int index = 0; index < HEADERS.size(); index++) {
            if (!NORMALIZED_HEADERS.get(index).equals(normalizeHeader(readCell(headerRow, index).text()))) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid template header");
            }
        }
    }

    /** Solo valores literales: una formula no se evalua ni se usa su resultado guardado. */
    private ImportCell readCell(Row row, int cellIndex) {
        Cell cell = row.getCell(cellIndex, Row.MissingCellPolicy.RETURN_BLANK_AS_NULL);
        if (cell == null) {
            return ImportCell.EMPTY;
        }
        return switch (cell.getCellType()) {
            case STRING -> new ImportCell(cell.getStringCellValue(), null);
            case BOOLEAN -> new ImportCell(Boolean.toString(cell.getBooleanCellValue()), null);
            case NUMERIC -> numberCell(cell);
            case FORMULA -> new ImportCell(formulaText(cell), "contains a formula");
            case ERROR -> new ImportCell(errorText(cell), "contains an Excel error");
            case BLANK, _NONE -> ImportCell.EMPTY;
        };
    }

    /** Fecha, hora y porcentaje se ven distintos de lo que Excel guarda (12-5 es 46027; 50 % es 0,5): no se adivina. */
    private ImportCell numberCell(Cell cell) {
        String number = BigDecimal.valueOf(cell.getNumericCellValue()).stripTrailingZeros().toPlainString();
        CellStyle style = cell.getCellStyle();
        if (style == null) {
            return new ImportCell(number, null);
        }
        String format = style.getDataFormatString();
        // POI trata "S/ "0 como fecha y no reconoce d" de "mmmm: se le pasa el formato sin el texto fijo.
        String pattern = format == null ? "" : FORMAT_LITERALS.matcher(format).replaceAll("");
        if (DateUtil.isADateFormat(style.getDataFormat(), pattern)) {
            return new ImportCell(shownText(cell, number), "has a date or time format");
        }
        if (pattern.contains("%")) {
            return new ImportCell(shownText(cell, number), "has a percentage format");
        }
        return new ImportCell(number, null);
    }

    /** Lo que el usuario ve en Excel, para que reconozca la celda rechazada. */
    private String shownText(Cell cell, String number) {
        try {
            String shown = new DataFormatter(Locale.ROOT).formatCellValue(cell);
            return shown.isBlank() ? number : shown;
        } catch (RuntimeException ex) {
            return number;
        }
    }

    private String formulaText(Cell cell) {
        try {
            return "=" + cell.getCellFormula();
        } catch (RuntimeException ex) {
            // Una formula que POI no sabe escribir se rechaza igual; solo se pierde su texto.
            return "=";
        }
    }

    private String errorText(Cell cell) {
        String error = ((XSSFCell) cell).getErrorCellString();
        return error == null || error.isBlank() ? "#ERROR!" : error;
    }

    private String normalizeHeader(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }
}

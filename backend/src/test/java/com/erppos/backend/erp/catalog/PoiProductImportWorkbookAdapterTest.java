package com.erppos.backend.erp.catalog;

import com.erppos.backend.erp.catalog.application.usecase.ProductImportUseCase;
import com.erppos.backend.erp.catalog.infrastructure.imports.PoiProductImportWorkbookAdapter;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.openxml4j.opc.OPCPackage;
import org.apache.poi.poifs.crypt.EncryptionInfo;
import org.apache.poi.poifs.crypt.EncryptionMode;
import org.apache.poi.poifs.crypt.Encryptor;
import org.apache.poi.poifs.filesystem.POIFSFileSystem;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.FormulaError;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFCell;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Lectura con los tipos de celda reales de Excel: solo los valores literales son utilizables. */
class PoiProductImportWorkbookAdapterTest {
    private static final int BARCODE = 1;
    private static final int PRICE = 6;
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

    /** Excel guarda un numero distinto del que se ve (12-5 es una fecha; 50 % es 0,5): no se adivina cual queria el usuario. */
    @ParameterizedTest
    @ValueSource(strings = {"m/d/yy", "d-mmm", "dd/mm/yyyy", "h:mm", "hh:mm:ss", "[h]:mm:ss", "mmm-yy",
            "[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy", "[$-F400]h:mm:ss\\ AM/PM",
            "d\" de \"mmmm\" de \"yyyy", "[$-280A]d\" de \"mmmm\" de \"yyyy;@", "d\" de \"mmmm", "h\" hrs \"",
            "[h]:mm", "[mm]:ss", "[s]"})
    void rejectsANumberShownAsADateOrTimeInEveryColumn(String format) throws Exception {
        for (int column = 0; column < COLUMNS.size(); column++) {
            ProductImportUseCase.ParsedRow row = parse(column, numberShownAs(46027, format));

            assertEquals(Map.of(COLUMNS.get(column), "has a date or time format"), row.cellProblems());
        }
        assertEquals(Map.of("salePrice", "has a date or time format"), parse(PRICE, numberShownAs(-1, format)).cellProblems());
    }

    @ParameterizedTest
    @ValueSource(strings = {"0%", "0.00%", "0.0 %", "#,##0%;-#,##0%", "[Red]0%"})
    void rejectsANumberShownAsAPercentageInEveryColumn(String format) throws Exception {
        for (int column = 0; column < COLUMNS.size(); column++) {
            ProductImportUseCase.ParsedRow row = parse(column, numberShownAs(0.5, format));

            assertEquals(Map.of(COLUMNS.get(column), "has a percentage format"), row.cellProblems());
        }
    }

    /** Un signo % o unas letras de fecha escritos como texto fijo del formato no cambian el numero guardado. */
    @ParameterizedTest
    @ValueSource(strings = {"General", "0", "0.00", "#,##0.00", "000000", "\"S/ \"#,##0.00", "[$S/-es-PE] #,##0.00",
            "_-\"S/\"* #,##0.00_-;-\"S/\"* #,##0.00_-", "0\" %\"", "0\\%", "#,##0 \"und/mes\"", "[Red]0.00", "@",
            "\"S/ \"0", "\"S/. \"0", "\"DS-\"000000"})
    void keepsNumbersWhoseFormatDoesNotChangeThem(String format) throws Exception {
        ProductImportUseCase.ParsedRow row = parse(PRICE, numberShownAs(12.5, format));

        assertEquals("12.5", row.salePrice());
        assertEquals(Map.of(), row.cellProblems());
    }

    @Test
    void keepsTextThatOnlyLooksLikeADateAndIgnoresFormattedEmptyCells() throws Exception {
        ProductImportUseCase.ParsedRow row = parse(BARCODE, cell -> {
            cell.getRow().getCell(2).setCellValue("12-05-2026");
            cell.getRow().getCell(0).setCellValue("50%");
            numberShownAs(0, "dd/mm/yyyy").accept(cell);
            cell.setBlank();
        });

        assertEquals("12-05-2026", row.name());
        assertEquals("50%", row.sku());
        assertEquals("", row.barcode());
        assertEquals(Map.of(), row.cellProblems());
    }

    /** Algunos generadores escriben styles.xml sin cellXfs: POI devuelve entonces un estilo nulo. */
    @Test
    void readsANumberFromAWorkbookWithoutCellStyles() throws Exception {
        byte[] original = workbook(PRICE, cell -> cell.setCellValue(12.5));
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (ZipInputStream input = new ZipInputStream(new ByteArrayInputStream(original));
             ZipOutputStream zip = new ZipOutputStream(output)) {
            for (ZipEntry entry = input.getNextEntry(); entry != null; entry = input.getNextEntry()) {
                byte[] bytes = input.readAllBytes();
                if (entry.getName().equals("xl/styles.xml")) {
                    String xml = new String(bytes, StandardCharsets.UTF_8);
                    String stripped = xml.replaceAll("(?s)<cellXfs[ >].*?</cellXfs>", "");
                    assertTrue(!stripped.equals(xml), "styles.xml no contiene cellXfs");
                    bytes = stripped.getBytes(StandardCharsets.UTF_8);
                }
                zip.putNextEntry(new ZipEntry(entry.getName()));
                zip.write(bytes);
            }
        }

        ProductImportUseCase.ParsedRow row = adapter.parse(output.toByteArray()).get(0);

        assertEquals("12.5", row.salePrice());
        assertEquals(Map.of(), row.cellProblems());
    }

    private static Consumer<Cell> numberShownAs(double value, String format) {
        return cell -> {
            Workbook workbook = cell.getSheet().getWorkbook();
            CellStyle style = workbook.createCellStyle();
            style.setDataFormat(workbook.createDataFormat().getFormat(format));
            cell.setCellValue(value);
            cell.setCellStyle(style);
        };
    }

    /** Contraseña, .xls renombrado o contenido ajeno: es un archivo no admitido, no un fallo del servidor. */
    @ParameterizedTest
    @MethodSource("unreadableFiles")
    void rejectsAFileThatIsNotAReadableXlsxWithoutAServerError(byte[] content) {
        ResponseStatusException rejected = assertThrows(ResponseStatusException.class, () -> adapter.parse(content));

        assertEquals(400, rejected.getStatusCode().value());
        assertEquals("Invalid .xlsx file", rejected.getReason());
    }

    private static Stream<Named<byte[]>> unreadableFiles() throws Exception {
        byte[] template = new PoiProductImportWorkbookAdapter().createTemplate();
        ByteArrayOutputStream legacy = new ByteArrayOutputStream();
        try (HSSFWorkbook workbook = new HSSFWorkbook()) {
            workbook.createSheet("products");
            workbook.write(legacy);
        }
        ByteArrayOutputStream protectedFile = new ByteArrayOutputStream();
        try (POIFSFileSystem fileSystem = new POIFSFileSystem();
             OPCPackage source = OPCPackage.open(new ByteArrayInputStream(template))) {
            Encryptor encryptor = new EncryptionInfo(EncryptionMode.agile).getEncryptor();
            encryptor.confirmPassword("synthetic");
            try (OutputStream encrypted = encryptor.getDataStream(fileSystem)) {
                source.save(encrypted);
            }
            fileSystem.writeFilesystem(protectedFile);
        }
        ByteArrayOutputStream otherZip = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(otherZip)) {
            zip.putNextEntry(new ZipEntry("notas.txt"));
            zip.write(1);
        }
        return Stream.of(
                Named.of("xls renombrado", legacy.toByteArray()),
                Named.of("xlsx con contraseña", protectedFile.toByteArray()),
                Named.of("texto renombrado", "sku;name".getBytes(StandardCharsets.UTF_8)),
                Named.of("zip que no es un libro", otherZip.toByteArray()),
                Named.of("xlsx truncado", Arrays.copyOf(template, template.length / 2)));
    }

    /** CVE-2025-31672: dos entradas con el mismo nombre permiten que cada programa lea un contenido distinto. */
    @ParameterizedTest
    @ValueSource(strings = {"xl/worksheets/sheet1.xml", "xl/sharedStrings.xml", "xl/workbook.xml", "[Content_Types].xml"})
    void rejectsAWorkbookWithTwoZipEntriesOfTheSameName(String entry) throws Exception {
        byte[] original = workbook(ACTIVE, cell -> cell.setCellValue("inactivo"));
        assertEquals(1, adapter.parse(original).size());

        ResponseStatusException rejected = assertThrows(ResponseStatusException.class,
                () -> adapter.parse(withDuplicatedEntry(original, entry)));

        assertEquals(400, rejected.getStatusCode().value());
    }

    /** ZipOutputStream no admite nombres repetidos: se escribe con un nombre gemelo y se renombra en los bytes. */
    private static byte[] withDuplicatedEntry(byte[] source, String name) throws Exception {
        String twin = name.substring(0, name.length() - 1) + "~";
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        boolean duplicated = false;
        try (ZipInputStream input = new ZipInputStream(new ByteArrayInputStream(source));
             ZipOutputStream zip = new ZipOutputStream(output)) {
            for (ZipEntry entry = input.getNextEntry(); entry != null; entry = input.getNextEntry()) {
                byte[] bytes = input.readAllBytes();
                zip.putNextEntry(new ZipEntry(entry.getName()));
                zip.write(bytes);
                if (entry.getName().equals(name)) {
                    zip.putNextEntry(new ZipEntry(twin));
                    zip.write(bytes);
                    duplicated = true;
                }
            }
        }
        assertTrue(duplicated, "la plantilla no contiene " + name);
        // ISO-8859-1 conserva cada byte; solo cambia el nombre en la cabecera local y en el directorio central.
        String patched = output.toString(StandardCharsets.ISO_8859_1).replace(twin, name);
        return patched.getBytes(StandardCharsets.ISO_8859_1);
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

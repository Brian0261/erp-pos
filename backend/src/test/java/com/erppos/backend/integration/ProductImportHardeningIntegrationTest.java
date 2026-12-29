package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.jayway.jsonpath.JsonPath;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.FormulaError;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MvcResult;

import java.io.ByteArrayOutputStream;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * Endurecimiento del importador: solo valores literales, longitudes por fila y errores de persistencia clasificados.
 * Sin imports de Jackson a proposito, para que compile tambien con Jackson 3.
 */
class ProductImportHardeningIntegrationTest extends AbstractHttpIntegrationTest {
    private static final String[] HEADERS = {"sku", "barcode", "name", "description", "category", "unit", "salePrice", "active"};

    @Autowired
    private JdbcTemplate jdbc;

    private String admin;
    private String suffix;

    private void references() throws Exception {
        admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        suffix = Long.toString(System.nanoTime());
        createCategory(admin, suffix);
        createUnit(admin, suffix);
    }

    @Test
    void aFormulaInAnyColumnRejectsTheRowEvenWithACachedResult() throws Exception {
        references();
        String prefix = "HF-" + suffix + "-";
        byte[] content = workbook(sheet -> {
            for (int column = 0; column < HEADERS.length; column++) {
                String[] values = values(prefix + column);
                values[1] = "BC" + column + "-" + suffix;
                values[3] = "Descripcion";
                Row row = write(sheet, column + 1, values);
                Cell cell = row.getCell(column);
                cell.setCellFormula(column == 6 ? "1+1" : "\"" + values[column] + "\"");
                sheet.getWorkbook().getCreationHelper().createFormulaEvaluator().evaluateFormulaCell(cell);
            }
        });

        assertRejected(content, "contains a formula", HEADERS);
    }

    @Test
    void aFormulaWithoutCachedResultNeverBecomesZeroOrInactive() throws Exception {
        references();
        String prefix = "HN-" + suffix + "-";
        String[] columns = {"sku", "name", "salePrice", "active"};
        int[] indexes = {0, 2, 6, 7};
        byte[] content = workbook(sheet -> {
            for (int row = 0; row < columns.length; row++) {
                write(sheet, row + 1, values(prefix + row)).getCell(indexes[row]).setCellFormula("1+1");
            }
        });

        assertRejected(content, "contains a formula", columns);
    }

    @Test
    void anExcelErrorInAnyColumnRejectsTheRow() throws Exception {
        references();
        String prefix = "HE-" + suffix + "-";
        byte[] content = workbook(sheet -> {
            for (int column = 0; column < HEADERS.length; column++) {
                write(sheet, column + 1, values(prefix + column)).getCell(column).setCellErrorValue(FormulaError.NA.getCode());
            }
        });

        assertRejected(content, "contains an Excel error", HEADERS);
    }

    @Test
    void mergedCellsRejectEveryAffectedDataRowAndNeverActivateThem() throws Exception {
        references();
        String prefix = "HM-" + suffix + "-";
        byte[] content = workbook(sheet -> {
            for (int row = 1; row <= 4; row++) {
                String[] values = values(prefix + row);
                values[7] = row == 1 ? "no" : row == 4 ? "si" : "";
                write(sheet, row, values);
            }
            sheet.addMergedRegion(new CellRangeAddress(1, 3, 7, 7));
        });

        String preview = upload("preview", content);
        assertEquals(1, (int) JsonPath.read(preview, "$.validRows"));
        assertEquals(3, (int) JsonPath.read(preview, "$.invalidRows"));
        for (int row = 0; row < 3; row++) {
            assertEquals(List.of("active is part of merged cells"), JsonPath.read(preview, "$.rows[" + row + "].errors"));
        }

        String confirm = upload("confirm-file", content);
        assertEquals(1, (int) JsonPath.read(confirm, "$.createdRows"));
        assertEquals(List.of(prefix + 4), skus(prefix));
    }

    @Test
    void overlongFieldsAreRejectedPerRowAndTheExactLimitsAreAccepted() throws Exception {
        references();
        String[] exact = {pad("HL-" + suffix + "-A", 60), pad("HLA" + suffix, 50), "ñ".repeat(180), "é".repeat(500)};
        String emoji = "📘";
        List<String[]> rows = new ArrayList<>();
        rows.add(limitRow("  " + exact[0] + "  ", " " + exact[1] + " ", " " + exact[2] + " ", exact[3]));
        rows.add(limitRow(pad("HL-" + suffix + "-B", 61), "", "Nombre B", ""));
        rows.add(limitRow("HL-" + suffix + "-C", pad("HLC" + suffix, 51), "Nombre C", ""));
        rows.add(limitRow("HL-" + suffix + "-D", "", "n".repeat(181), ""));
        rows.add(limitRow("HL-" + suffix + "-E", "", "Nombre E", "d".repeat(501)));
        rows.add(limitRow("HL-" + suffix + "-F", "", emoji.repeat(91), ""));
        rows.add(limitRow("HL-" + suffix + "-G", "", emoji.repeat(90), ""));
        byte[] content = workbook(sheet -> {
            for (int row = 0; row < rows.size(); row++) {
                write(sheet, row + 1, rows.get(row));
            }
        });

        String preview = upload("preview", content);
        assertEquals(2, (int) JsonPath.read(preview, "$.validRows"));
        assertEquals(List.of("SKU exceeds 60 characters"), JsonPath.read(preview, "$.rows[1].errors"));
        assertEquals(List.of("Barcode exceeds 50 characters"), JsonPath.read(preview, "$.rows[2].errors"));
        assertEquals(List.of("Name exceeds 180 characters"), JsonPath.read(preview, "$.rows[3].errors"));
        assertEquals(List.of("Description exceeds 500 characters"), JsonPath.read(preview, "$.rows[4].errors"));
        assertEquals(List.of("Name exceeds 180 characters"), JsonPath.read(preview, "$.rows[5].errors"));

        String confirm = upload("confirm-file", content);
        assertEquals(2, (int) JsonPath.read(confirm, "$.createdRows"));
        assertEquals(5, (int) JsonPath.read(confirm, "$.rejectedRows"));
        Map<String, Object> stored = jdbc.queryForMap("select * from products where sku = ?", exact[0]);
        assertEquals(exact[1], stored.get("barcode"));
        assertEquals(exact[2], stored.get("name"));
        assertEquals(exact[3], stored.get("description"));
    }

    @Test
    void theJsonConfirmationAppliesTheSameRowRules() throws Exception {
        references();
        var rows = objectMapper.createArrayNode();
        String[][] data = {
                {pad("HJ-" + suffix + "-long", 61), "Nombre"},
                {"HJ-" + suffix + "-name", "n".repeat(181)},
                {"HJ-" + suffix + "-ok", "Nombre valido"},
        };
        for (int index = 0; index < data.length; index++) {
            var row = rows.addObject();
            row.put("rowNumber", index + 2);
            row.put("sku", data[index][0]);
            row.put("name", data[index][1]);
            row.put("category", "CAT-IT-" + suffix);
            row.put("unit", "UIT" + suffix);
            row.put("salePrice", "1.00");
        }

        MvcResult result = mockMvc.perform(post("/api/v1/products/import/confirm").with(session(admin))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.createObjectNode().set("rows", rows).toString())).andReturn();

        assertEquals(200, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        String body = result.getResponse().getContentAsString();
        assertEquals(1, (int) JsonPath.read(body, "$.createdRows"));
        assertEquals(List.of("SKU exceeds 60 characters"), JsonPath.read(body, "$.rows[0].errors"));
        assertEquals(List.of("Name exceeds 180 characters"), JsonPath.read(body, "$.rows[1].errors"));
        assertEquals(List.of("HJ-" + suffix + "-ok"), skus("HJ-" + suffix));
    }

    @Test
    void aSkuTakenByAnotherTransactionWhileSavingRejectsOnlyThatRow() throws Exception {
        references();
        assertOnlyTheContestedRowIsRejected("HS-" + suffix, "sku", "SKU already exists");
    }

    @Test
    void aBarcodeTakenByAnotherTransactionWhileSavingRejectsOnlyThatRow() throws Exception {
        references();
        assertOnlyTheContestedRowIsRejected("HB-" + suffix, "barcode", "Barcode already exists");
    }

    /** Sea cual sea el entrelazado, cada producto se crea una sola vez y la otra peticion lo informa como existente. */
    @Test
    void twoSimultaneousConfirmationsCreateEachProductOnce() throws Exception {
        references();
        String prefix = "HC-" + suffix + "-";
        int products = 40;
        byte[] content = workbook(sheet -> {
            for (int row = 1; row <= products; row++) {
                String[] values = values(prefix + row);
                values[1] = "BC" + row + "-" + suffix;
                write(sheet, row, values);
            }
        });
        var start = new java.util.concurrent.CyclicBarrier(2);
        java.util.function.Supplier<String> confirm = () -> {
            try {
                start.await(30, TimeUnit.SECONDS);
                return upload("confirm-file", content);
            } catch (Exception ex) {
                throw new IllegalStateException(ex);
            }
        };

        CompletableFuture<String> first = CompletableFuture.supplyAsync(confirm);
        CompletableFuture<String> second = CompletableFuture.supplyAsync(confirm);
        String one = first.get(60, TimeUnit.SECONDS), two = second.get(60, TimeUnit.SECONDS);

        assertEquals(products, (int) JsonPath.read(one, "$.createdRows") + (int) JsonPath.read(two, "$.createdRows"));
        assertEquals(products, skus(prefix).size());
    }

    /** Un fallo tecnico o una restriccion no clasificada nunca se convierten en un rechazo de fila. */
    @Test
    void anUnclassifiedDatabaseFailureAbortsAndKeepsTheRowsAlreadyCreated() throws Exception {
        references();
        jdbc.execute("create function qa_import_failure() returns trigger language plpgsql as $$ begin "
                + "if new.sku like 'QA-BOOM-%' then raise exception 'synthetic technical failure'; end if; "
                + "if new.sku like 'QA-CHECK-%' then raise exception 'synthetic integrity failure' using errcode = 'check_violation'; end if; "
                + "return new; end $$");
        jdbc.execute("create trigger qa_import_failure before insert on products for each row execute function qa_import_failure()");
        try {
            for (String marker : List.of("QA-BOOM-", "QA-CHECK-")) {
                String prefix = "HT-" + marker + suffix + "-";
                byte[] content = workbook(sheet -> {
                    write(sheet, 1, values(prefix + "1"));
                    write(sheet, 2, values(marker + suffix));
                    write(sheet, 3, values(prefix + "3"));
                });

                MvcResult result = mockMvc.perform(multipart("/api/v1/products/import/confirm-file")
                        .file(xlsx(content)).with(session(admin))).andReturn();

                assertEquals(marker.equals("QA-BOOM-") ? 500 : 409, result.getResponse().getStatus());
                assertEquals(List.of(prefix + "1"), skus(prefix));
            }
        } finally {
            jdbc.execute("drop trigger qa_import_failure on products");
            jdbc.execute("drop function qa_import_failure()");
        }
    }

    @Test
    void aLiteralZeroPriceIsStillImportedAndStockIsNotTouched() throws Exception {
        references();
        String sku = "HZ-" + suffix;
        byte[] content = workbook(sheet -> write(sheet, 1, values(sku)).getCell(6).setCellValue(0d));
        long movements = jdbc.queryForObject("select count(*) from inventory_movements", Long.class);

        assertEquals(1, (int) JsonPath.read(upload("confirm-file", content), "$.createdRows"));

        assertEquals(0, jdbc.queryForObject("select sale_price from products where sku = ?", java.math.BigDecimal.class, sku).signum());
        assertEquals(movements, jdbc.queryForObject("select count(*) from inventory_movements", Long.class));
    }

    @Test
    void formattedNumbersAndTypedFormulasAreRejectedPerRowAndTheRestIsImported() throws Exception {
        references();
        String prefix = "HX-" + suffix + "-";
        String barcode = "000" + suffix;
        byte[] content = workbook(sheet -> {
            var styles = sheet.getWorkbook();
            var date = styles.createCellStyle();
            date.setDataFormat((short) 14);
            var percent = styles.createCellStyle();
            percent.setDataFormat((short) 9);

            Cell price = write(sheet, 1, values(prefix + 1)).getCell(6);
            price.setCellValue(46027d);
            price.setCellStyle(date);
            Cell state = write(sheet, 2, values(prefix + 2)).getCell(7);
            state.setCellValue(1d);
            state.setCellStyle(percent);
            write(sheet, 3, values("=" + prefix + 3));
            String[] valid = values(prefix + 4);
            valid[1] = barcode;
            valid[7] = "inactivo";
            write(sheet, 4, valid);
        });

        String preview = upload("preview", content);
        assertEquals(List.of("salePrice has a date or time format"), JsonPath.read(preview, "$.rows[0].errors"));
        assertEquals(List.of("active has a percentage format"), JsonPath.read(preview, "$.rows[1].errors"));
        assertEquals(List.of("SKU must not start with ="), JsonPath.read(preview, "$.rows[2].errors"));

        assertEquals(1, (int) JsonPath.read(upload("confirm-file", content), "$.createdRows"));
        assertEquals(List.of(prefix + 4), skus(prefix));
        assertEquals(0, jdbc.queryForObject("select count(*) from products where sku = ?", Integer.class, "=" + prefix + 3));
        assertEquals(barcode, jdbc.queryForObject("select barcode from products where sku = ?", String.class, prefix + 4));
        assertEquals(false, jdbc.queryForObject("select active from products where sku = ?", Boolean.class, prefix + 4));
    }

    private void assertOnlyTheContestedRowIsRejected(String prefix, String key, String expectedError) throws Exception {
        String contestedSku = prefix + "-2", contestedBarcode = "BC-" + prefix;
        byte[] content = workbook(sheet -> {
            write(sheet, 1, values(prefix + "-1"));
            String[] contested = values(contestedSku);
            contested[1] = contestedBarcode;
            write(sheet, 2, contested);
            write(sheet, 3, values(prefix + "-3"));
        });
        Map<String, Object> references = jdbc.queryForMap(
                "select (select id from categories where name = ?) category_id, (select id from units where code = ?) unit_id",
                "CAT-IT-" + suffix, "UIT" + suffix);

        try (Connection holder = jdbc.getDataSource().getConnection()) {
            holder.setAutoCommit(false);
            // El otro proceso aun no confirma: las comprobaciones previas no lo ven y el choque ocurre al insertar.
            try (PreparedStatement insert = holder.prepareStatement(
                    "insert into products (sku, barcode, name, category_id, unit_id, sale_price, active) values (?, ?, 'Otro proceso', ?, ?, 1, true)")) {
                insert.setString(1, key.equals("sku") ? contestedSku : prefix + "-other");
                insert.setString(2, key.equals("barcode") ? contestedBarcode : null);
                insert.setObject(3, references.get("category_id"));
                insert.setObject(4, references.get("unit_id"));
                insert.executeUpdate();
            }
            CompletableFuture<MvcResult> running = CompletableFuture.supplyAsync(() -> {
                try {
                    return mockMvc.perform(multipart("/api/v1/products/import/confirm-file")
                            .file(xlsx(content)).with(session(admin))).andReturn();
                } catch (Exception ex) {
                    throw new IllegalStateException(ex);
                }
            });
            awaitBlockedProductInsert(running);
            holder.commit();

            MvcResult result = running.get(60, TimeUnit.SECONDS);
            String body = result.getResponse().getContentAsString();
            assertEquals(200, result.getResponse().getStatus(), body);
            assertEquals(2, (int) JsonPath.read(body, "$.createdRows"));
            assertEquals(List.of(expectedError), JsonPath.read(body, "$.rows[1].errors"));
            assertEquals(false, JsonPath.read(body, "$.rows[1].created"));
            assertEquals("Otro proceso", jdbc.queryForObject("select name from products where "
                    + key + " = ?", String.class, key.equals("sku") ? contestedSku : contestedBarcode));
        }
    }

    private void awaitBlockedProductInsert(CompletableFuture<?> running) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (jdbc.queryForObject("select count(*) from pg_stat_activity where wait_event_type = 'Lock' "
                + "and query ~* 'insert\\s+into\\s+products'", Integer.class) == 0) {
            assertTrue(!running.isDone() && System.nanoTime() < deadline, "the import never blocked on the contested key");
            TimeUnit.MILLISECONDS.sleep(20);
        }
    }

    private void assertRejected(byte[] content, String problem, String[] columns) throws Exception {
        String preview = upload("preview", content);
        assertEquals(0, (int) JsonPath.read(preview, "$.validRows"), preview);
        assertEquals(columns.length, (int) JsonPath.read(preview, "$.invalidRows"));
        for (int row = 0; row < columns.length; row++) {
            assertEquals(List.of(columns[row] + " " + problem), JsonPath.read(preview, "$.rows[" + row + "].errors"));
        }
        long before = jdbc.queryForObject("select count(*) from products", Long.class);

        String confirm = upload("confirm-file", content);

        assertEquals(0, (int) JsonPath.read(confirm, "$.createdRows"));
        assertEquals(before, jdbc.queryForObject("select count(*) from products", Long.class));
    }

    /** Un archivo ilegible se rechaza como peticion invalida: la pantalla sabe que no se proceso nada. */
    @Test
    void anUnreadableFileIsAClientErrorInPreviewAndConfirm() throws Exception {
        references();
        byte[] content = "sku;name".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        for (String operation : new String[]{"preview", "confirm-file"}) {
            MvcResult result = mockMvc.perform(multipart("/api/v1/products/import/" + operation)
                    .file(xlsx(content)).with(session(admin))).andReturn();
            String body = result.getResponse().getContentAsString();

            assertEquals(400, result.getResponse().getStatus(), body);
            assertEquals("Invalid .xlsx file", JsonPath.read(body, "$.message"));
        }
    }

    private String upload(String operation, byte[] content) throws Exception {
        MvcResult result = mockMvc.perform(multipart("/api/v1/products/import/" + operation)
                .file(xlsx(content)).with(session(admin))).andReturn();
        String body = result.getResponse().getContentAsString();
        assertEquals(200, result.getResponse().getStatus(), body);
        return body;
    }

    private List<String> skus(String prefix) {
        return jdbc.queryForList("select sku from products where sku like ? order by sku", String.class, prefix + "%");
    }

    private String[] values(String sku) {
        return new String[]{sku, "", "Synthetic " + sku, "", "CAT-IT-" + suffix, "UIT" + suffix, "1.00", "si"};
    }

    private String[] limitRow(String sku, String barcode, String name, String description) {
        return new String[]{sku, barcode, name, description, "CAT-IT-" + suffix, "UIT" + suffix, "1.00", "si"};
    }

    private static String pad(String value, int length) {
        return value + "x".repeat(length - value.length());
    }

    private static Row write(Sheet sheet, int index, String[] values) {
        Row row = sheet.createRow(index);
        for (int column = 0; column < values.length; column++) {
            row.createCell(column).setCellValue(values[column]);
        }
        return row;
    }

    private static byte[] workbook(Consumer<Sheet> content) throws Exception {
        try (var workbook = new XSSFWorkbook(); var output = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("products");
            write(sheet, 0, HEADERS);
            content.accept(sheet);
            workbook.write(output);
            return output.toByteArray();
        }
    }

    private static MockMultipartFile xlsx(byte[] content) {
        return new MockMultipartFile("file", "products.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", content);
    }
}

package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MvcResult;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ProductImportIntegrationTest extends AbstractHttpIntegrationTest {

    @Autowired
    private JdbcTemplate jdbc;

    @Test
    void shouldDownloadTemplate() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);

        mockMvc.perform(get("/api/v1/products/import/template")
                        .with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, org.hamcrest.Matchers.containsString("products-import-template.xlsx")));
    }

    @Test
    void shouldPreviewValidRowsWithoutCreatingProducts() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "products.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                workbookBytes(new String[][]{{
                        "SKU-IMP-" + suffix,
                        "BC-IMP-" + suffix,
                        "Producto Importado " + suffix,
                        "Sin stock",
                        "CAT-IT-" + suffix,
                        "UIT" + suffix,
                        "12.50",
                        "true"
                }})
        );

        mockMvc.perform(multipart("/api/v1/products/import/preview")
                        .file(file)
                        .with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.validRows").value(1))
                .andExpect(jsonPath("$.invalidRows").value(0));

        mockMvc.perform(get("/api/v1/products/search")
                        .with(session(adminToken))
                        .param("q", "SKU-IMP-" + suffix))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
    }

    @Test
    void shouldReturnRowErrorsInPreview() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "products.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                workbookBytes(new String[][]{{
                        "",
                        "",
                        "",
                        "",
                        "NO-EXISTE",
                        "BAD",
                        "-1",
                        "quizas"
                }})
        );

        mockMvc.perform(multipart("/api/v1/products/import/preview")
                        .file(file)
                        .with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.invalidRows").value(1))
                .andExpect(jsonPath("$.rows[0].errors").isArray());
    }

    @Test
    void shouldConfirmAndCreateProducts() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);

        ObjectNode row = objectMapper.createObjectNode();
        row.put("rowNumber", 2);
        row.put("sku", "SKU-CONF-" + suffix);
        row.putNull("barcode");
        row.put("name", "Producto Confirmado " + suffix);
        row.putNull("description");
        row.put("category", "CAT-IT-" + suffix);
        row.put("unit", "UIT" + suffix);
        row.put("salePrice", "15.25");
        row.put("active", "true");
        ArrayNode rows = objectMapper.createArrayNode().add(row);
        ObjectNode payload = objectMapper.createObjectNode().set("rows", rows);

        mockMvc.perform(post("/api/v1/products/import/confirm")
                        .with(session(adminToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(1))
                .andExpect(jsonPath("$.rows[0].created").value(true));
    }

    @Test
    void shouldConfirmFileAndCreateProducts() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "products.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                workbookBytes(new String[][]{{
                        "SKU-CONF-FILE-" + suffix,
                        "BC-CONF-FILE-" + suffix,
                        "Producto Confirmado File " + suffix,
                        "Sin stock",
                        "CAT-IT-" + suffix,
                        "UIT" + suffix,
                        "18.50",
                        "true"
                }})
        );

        mockMvc.perform(multipart("/api/v1/products/import/confirm-file")
                        .file(file)
                        .with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(1))
                .andExpect(jsonPath("$.rows[0].created").value(true));
    }

    @Test
    void shouldRejectExistingSkuDuringConfirmRevalidation() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        long categoryId = createCategory(adminToken, suffix);
        long unitId = createUnit(adminToken, suffix);
        createProduct(adminToken, categoryId, unitId, "EXIST-" + suffix, BigDecimal.ONE);

        ObjectNode row = objectMapper.createObjectNode();
        row.put("rowNumber", 2);
        row.put("sku", "SKU-IT-EXIST-" + suffix);
        row.putNull("barcode");
        row.put("name", "Producto Confirmado " + suffix);
        row.putNull("description");
        row.put("category", "CAT-IT-" + suffix);
        row.put("unit", "UIT" + suffix);
        row.put("salePrice", "15.25");
        row.put("active", "true");
        ArrayNode rows = objectMapper.createArrayNode().add(row);
        ObjectNode payload = objectMapper.createObjectNode().set("rows", rows);

        mockMvc.perform(post("/api/v1/products/import/confirm")
                        .with(session(adminToken))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(0))
                .andExpect(jsonPath("$.rows[0].errors[0]").value("SKU already exists"));
    }

    @Test
    void shouldForbidNonAdminImport() throws Exception {
        String supervisorToken = login(SUPERVISOR_EMAIL, SUPERVISOR_PASSWORD);

        mockMvc.perform(get("/api/v1/products/import/template")
                        .with(session(supervisorToken)))
                .andExpect(status().isForbidden());
    }

    /** H-42: archivo mixto. La vista previa y lo guardado en PostgreSQL coinciden, y un error de Excel no activa nada. */
    @Test
    void shouldPersistTheStateShownInPreviewForAMixedFile() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);
        String[] states = {"si", "no", "0", "Inactivo", "", "quizas", "si"};
        String[][] rows = new String[states.length][];
        for (int index = 0; index < states.length; index++) {
            rows[index] = importRow("H42-" + index + "-" + suffix, suffix, states[index]);
        }
        MockMultipartFile file = xlsx(withExcelErrorInActive(workbookBytes(rows), states.length));

        mockMvc.perform(multipart("/api/v1/products/import/preview").file(file).with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.validRows").value(5))
                .andExpect(jsonPath("$.invalidRows").value(2))
                .andExpect(jsonPath("$.rows[*].active").value(org.hamcrest.Matchers.contains(
                        "true", "false", "false", "false", "true", "quizas", "#N/A")))
                .andExpect(jsonPath("$.rows[5].errors[0]").value("active is invalid"))
                .andExpect(jsonPath("$.rows[6].errors[0]").value("active contains an Excel error"));
        assertEquals(List.of(), persistedStates("H42-%-" + suffix));

        mockMvc.perform(multipart("/api/v1/products/import/confirm-file").file(file).with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(5))
                .andExpect(jsonPath("$.rejectedRows").value(2));
        assertEquals(List.of(true, false, false, false, true), persistedStates("H42-%-" + suffix));
    }

    @Test
    void shouldPersistInactiveStateThroughJsonConfirm() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);
        ObjectNode row = objectMapper.createObjectNode();
        row.put("rowNumber", 2);
        row.put("sku", "H42-JSON-" + suffix);
        row.put("name", "Synthetic " + suffix);
        row.put("category", "CAT-IT-" + suffix);
        row.put("unit", "UIT" + suffix);
        row.put("salePrice", "1.00");
        row.put("active", "inactivo");
        ObjectNode payload = objectMapper.createObjectNode().set("rows", objectMapper.createArrayNode().add(row));

        mockMvc.perform(post("/api/v1/products/import/confirm").with(session(adminToken))
                        .contentType(MediaType.APPLICATION_JSON).content(payload.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(1));

        assertEquals(List.of(false), persistedStates("H42-JSON-" + suffix));
    }

    @Test
    void shouldNotChangeExistingProductsWhenReimportingTheOppositeState() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);
        String on = "H42-A-" + suffix, off = "H42-B-" + suffix;

        mockMvc.perform(multipart("/api/v1/products/import/confirm-file")
                        .file(xlsx(workbookBytes(new String[][]{importRow(on, suffix, "si"), importRow(off, suffix, "no")})))
                        .with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(2));
        List<Map<String, Object>> before = jdbc.queryForList("select * from products where sku in (?, ?) order by sku", on, off);

        mockMvc.perform(multipart("/api/v1/products/import/confirm-file")
                        .file(xlsx(workbookBytes(new String[][]{importRow(on, suffix, "no"), importRow(off, suffix, "si")})))
                        .with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(0))
                .andExpect(jsonPath("$.rows[*].errors[0]").value(org.hamcrest.Matchers.everyItem(
                        org.hamcrest.Matchers.is("SKU already exists"))));

        assertEquals(before, jdbc.queryForList("select * from products where sku in (?, ?) order by sku", on, off));
        assertEquals(List.of(true, false), persistedStates("H42-_-" + suffix));
    }

    @Test
    void shouldKeepAnImportedInactiveProductOutOfPosAndSales() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        createCategory(adminToken, suffix);
        createUnit(adminToken, suffix);
        long warehouseId = createWarehouse(adminToken, suffix);
        String on = "H42-ON-" + suffix, off = "H42-OFF-" + suffix;
        mockMvc.perform(multipart("/api/v1/products/import/confirm-file")
                        .file(xlsx(workbookBytes(new String[][]{importRow(on, suffix, "si"), importRow(off, suffix, "no")})))
                        .with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.createdRows").value(2));

        mockMvc.perform(get("/api/v1/pos/products/search").param("q", suffix)
                        .param("warehouseId", Long.toString(warehouseId)).with(session(adminToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].sku").value(org.hamcrest.Matchers.contains(on)));
        mockMvc.perform(get("/api/v1/pos/products/lookup").param("code", off)
                        .param("warehouseId", Long.toString(warehouseId)).with(session(adminToken)))
                .andExpect(status().isNotFound());

        // El rechazo no detalla el motivo, asi que se contrasta: la misma venta se admite en cuanto el producto se activa.
        long offId = jdbc.queryForObject("select id from products where sku = ?", Long.class, off);
        long cashId = openCash(adminToken, BigDecimal.ZERO, suffix);
        ObjectNode sale = objectMapper.createObjectNode().put("warehouseId", warehouseId);
        sale.putArray("items").addObject().put("productId", offId).put("quantity", 1).put("discountAmount", 0);
        sale.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 1);
        confirmSalePayload(sale);
        MvcResult rejected = prepareSaleFixture(adminToken, sale);
        assertNotNull(rejected, "an inactive product must not reach a prepared sale");
        assertEquals(422, rejected.getResponse().getStatus());
        assertEquals("NOT_STORED", JsonPath.read(rejected.getResponse().getContentAsString(), "$.outcome"));

        ObjectNode activation = objectMapper.createObjectNode().put("sku", off).put("name", "Synthetic " + off).put("salePrice", 1).put("active", true);
        Map<String, Object> references = jdbc.queryForMap("select category_id, unit_id from products where id = ?", offId);
        activation.put("categoryId", ((Number) references.get("category_id")).longValue());
        activation.put("unitId", ((Number) references.get("unit_id")).longValue());
        mockMvc.perform(put("/api/v1/products/{id}", offId).with(session(adminToken))
                        .contentType(MediaType.APPLICATION_JSON).content(activation.toString()))
                .andExpect(status().isOk());
        assertNull(prepareSaleFixture(adminToken, sale), "only the state made the sale unacceptable");
        String operationId = JsonPath.read(sale.toString(), "$.operationId");
        mockMvc.perform(post("/api/v1/sales/operations/{id}/cancel", operationId).with(session(adminToken)))
                .andExpect(status().isOk());
        closeCash(adminToken, cashId, BigDecimal.ZERO, suffix);
    }

    /** El alta manual sigue sin ofrecer el estado: un campo adicional del cliente no lo cambia. */
    @Test
    void shouldIgnoreAnActiveFieldInManualCreation() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String suffix = Long.toString(System.nanoTime());
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("sku", "H42-MANUAL-" + suffix);
        payload.put("name", "Synthetic " + suffix);
        payload.put("categoryId", createCategory(adminToken, suffix));
        payload.put("unitId", createUnit(adminToken, suffix));
        payload.put("salePrice", 1);
        payload.put("active", false);

        mockMvc.perform(post("/api/v1/products").with(session(adminToken))
                        .contentType(MediaType.APPLICATION_JSON).content(payload.toString()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.active").value(true));

        assertEquals(List.of(true), persistedStates("H42-MANUAL-" + suffix));
    }

    private String[] importRow(String sku, String suffix, String active) {
        return new String[]{sku, "", "Synthetic " + sku, "", "CAT-IT-" + suffix, "UIT" + suffix, "1.00", active};
    }

    private List<Boolean> persistedStates(String skuPattern) {
        return jdbc.queryForList("select active from products where sku like ? order by sku", Boolean.class, skuPattern);
    }

    private MockMultipartFile xlsx(byte[] content) {
        return new MockMultipartFile("file", "products.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", content);
    }

    private byte[] withExcelErrorInActive(byte[] content, int rowIndex) throws Exception {
        try (Workbook workbook = new XSSFWorkbook(new ByteArrayInputStream(content)); ByteArrayOutputStream outputStream = new ByteArrayOutputStream()) {
            workbook.getSheetAt(0).getRow(rowIndex).getCell(7).setCellErrorValue(org.apache.poi.ss.usermodel.FormulaError.NA.getCode());
            workbook.write(outputStream);
            return outputStream.toByteArray();
        }
    }

    private byte[] workbookBytes(String[][] dataRows) throws Exception {
        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream outputStream = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("products");
            Row header = sheet.createRow(0);
            String[] headers = {"sku", "barcode", "name", "description", "category", "unit", "salePrice", "active"};
            for (int index = 0; index < headers.length; index++) {
                header.createCell(index).setCellValue(headers[index]);
            }
            for (int rowIndex = 0; rowIndex < dataRows.length; rowIndex++) {
                Row row = sheet.createRow(rowIndex + 1);
                for (int cellIndex = 0; cellIndex < dataRows[rowIndex].length; cellIndex++) {
                    row.createCell(cellIndex).setCellValue(dataRows[rowIndex][cellIndex]);
                }
            }
            workbook.write(outputStream);
            return outputStream.toByteArray();
        }
    }
}

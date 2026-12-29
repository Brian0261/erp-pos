package com.erppos.backend.erp.catalog;

import com.erppos.backend.erp.shared.domain.policy.QuantityPolicy;

import com.erppos.backend.erp.catalog.application.port.ProductImportWorkbookPort;
import com.erppos.backend.erp.catalog.application.service.AuditUserProvider;
import com.erppos.backend.erp.catalog.application.service.ProductApplicationService;
import com.erppos.backend.erp.catalog.application.service.ProductImportApplicationService;
import com.erppos.backend.erp.catalog.application.usecase.CreateProductCommand;
import com.erppos.backend.erp.catalog.application.usecase.ProductImportUseCase;
import com.erppos.backend.erp.catalog.application.usecase.ProductUseCase;
import com.erppos.backend.erp.catalog.domain.model.Category;
import com.erppos.backend.erp.catalog.domain.model.Product;
import com.erppos.backend.erp.catalog.domain.model.Unit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mockito;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ProductImportApplicationServiceTest {
    private CatalogApplicationServiceTest.InMemoryCategoryRepository categoryRepository;
    private CatalogApplicationServiceTest.InMemoryUnitRepository unitRepository;
    private CatalogApplicationServiceTest.InMemoryProductRepository productRepository;
    private ProductImportApplicationService importService;

    @BeforeEach
    void setUp() {
        categoryRepository = new CatalogApplicationServiceTest.InMemoryCategoryRepository();
        unitRepository = new CatalogApplicationServiceTest.InMemoryUnitRepository();
        productRepository = new CatalogApplicationServiceTest.InMemoryProductRepository();
        ProductApplicationService productService = new ProductApplicationService(
                productRepository,
                categoryRepository,
                unitRepository,
                new AuditUserProvider()
        );
        importService = new ProductImportApplicationService(
                new FakeWorkbookPort(),
                productRepository,
                categoryRepository,
                unitRepository,
                productService
        );
    }

    @Test
    void shouldPreviewValidRowsWithoutCreatingProducts() {
        seedActiveCategoryAndUnit();

        ProductImportUseCase.PreviewResult preview = importService.preview("products.xlsx", new byte[]{1});

        assertEquals(1, preview.totalRows());
        assertEquals(1, preview.validRows());
        assertEquals(0, productRepository.findAll(org.springframework.data.domain.PageRequest.of(0, 10)).getTotalElements());
    }

    @Test
    void shouldReportErrorsPerRowInPreview() {
        seedInactiveCategoryAndUnit();

        ProductImportUseCase.PreviewResult preview = importService.preview("products.xlsx", new byte[]{2});

        assertEquals(0, preview.validRows());
        assertTrue(preview.rows().get(0).errors().contains("Category is inactive"));
        assertTrue(preview.rows().get(0).errors().contains("Unit is inactive"));
    }

    @Test
    void shouldCreateValidRowsOnConfirm() {
        seedActiveCategoryAndUnit();

        ProductImportUseCase.ConfirmResult confirm = importService.confirm(new ProductImportUseCase.ConfirmCommand(List.of(
                new ProductImportUseCase.ImportRowCommand(2, "SKU-IMPORT-1", null, "Producto Importado", null, "Utiles", "UND", "12.50", "true")
        )));

        assertEquals(1, confirm.createdRows());
        assertTrue(confirm.rows().get(0).created());
    }

    @Test
    void moneyCoreRejectsInvalidPricesPerRowAndAcceptsRedundantZeros() {
        seedActiveCategoryAndUnit();
        var result = importService.confirm(new ProductImportUseCase.ConfirmCommand(List.of(
                new ProductImportUseCase.ImportRowCommand(2, "QA-BAD", null, "Synthetic", null, "Utiles", "UND", "0.505", "true"),
                new ProductImportUseCase.ImportRowCommand(3, "QA-EXACT", null, "Synthetic", null, "Utiles", "UND", "1.230", "true")
        )));
        assertEquals(1, result.createdRows());
        assertFalse(result.rows().get(0).created());
        assertTrue(result.rows().get(0).errors().contains("salePrice is invalid"));
        assertFalse(productRepository.existsBySkuIgnoreCase("QA-BAD"));
        assertEquals(new BigDecimal("1.23"), productRepository.findById(result.rows().get(1).productId()).orElseThrow().salePrice());
    }

    @Test
    void shouldCreateValidRowsOnConfirmFile() {
        seedActiveCategoryAndUnit();

        ProductImportUseCase.ConfirmResult confirm = importService.confirmFile("products.xlsx", new byte[]{1});

        assertEquals(1, confirm.createdRows());
        assertTrue(confirm.rows().get(0).created());
    }

    @Test
    void shouldRejectExistingSkuOnConfirmRevalidation() {
        Category category = categoryRepository.save(new Category(null, "Utiles", null, true, null, null, "system", "system"));
        Unit unit = unitRepository.save(new Unit(null, "UND", "Unidad", QuantityPolicy.WHOLE, true, null, null, "system", "system"));
        productRepository.save(new Product(null, "SKU-IMPORT-1", null, "Previo", null, category.id(), unit.id(), BigDecimal.ONE, true, null, null, "system", "system"));

        ProductImportUseCase.ConfirmResult confirm = importService.confirm(new ProductImportUseCase.ConfirmCommand(List.of(
                new ProductImportUseCase.ImportRowCommand(2, "SKU-IMPORT-1", null, "Producto Importado", null, "Utiles", "UND", "12.50", "true")
        )));

        assertEquals(0, confirm.createdRows());
        assertTrue(confirm.rows().get(0).errors().contains("SKU already exists"));
    }

    @Test
    void shouldRejectNonXlsxPreview() {
        assertThrows(ResponseStatusException.class, () -> importService.preview("products.csv", new byte[]{1}));
    }

    @Test
    void shouldRejectNonXlsxConfirmFile() {
        assertThrows(ResponseStatusException.class, () -> importService.confirmFile("products.csv", new byte[]{1}));
    }

    /** H-42: lo que muestra la vista previa es lo que persiste cada una de las dos confirmaciones. */
    @ParameterizedTest(name = "[{0}] -> {1}")
    @CsvSource(ignoreLeadingAndTrailingWhitespace = false, nullValues = "NULL", value = {
            "true,true", "1,true", "activo,true", "si,true", "sí,true", "yes,true",
            "false,false", "0,false", "inactivo,false", "no,false",
            "TRUE,true", "Activo,true", "SÍ,true", "False,false", "NO,false", "INACTIVO,false",
            "  si  ,true", "  no  ,false", " Inactivo ,false",
            "NULL,true", "'',true", "'   ',true"
    })
    void activeStateInPreviewIsTheOnePersistedByBothConfirmations(String raw, boolean expected) {
        seedActiveCategoryAndUnit();
        ProductImportApplicationService service = importServiceFor(parsedRow(2, "SKU-FILE", raw));

        ProductImportUseCase.PreviewRow preview = service.preview("products.xlsx", new byte[]{1}).rows().get(0);
        assertTrue(preview.valid());
        assertEquals(Boolean.toString(expected), preview.active());
        assertFalse(productRepository.existsBySkuIgnoreCase("SKU-FILE"));

        assertEquals(expected, persistedActive(service.confirmFile("products.xlsx", new byte[]{1})));
        assertEquals(expected, persistedActive(service.confirm(new ProductImportUseCase.ConfirmCommand(List.of(
                new ProductImportUseCase.ImportRowCommand(2, "SKU-JSON", null, "Synthetic", null, "Utiles", "UND", "1.00", raw))))));
    }

    @ParameterizedTest(name = "[{0}]")
    @ValueSource(strings = {"quizas", "inactvo", "n", "s", "2", "-1", "0.0", "FALSO", "VERDADERO", "no\u00a0", "#N/A"})
    void unsupportedActiveValueIsRejectedAndShownAsWritten(String raw) {
        seedActiveCategoryAndUnit();
        ProductImportApplicationService service = importServiceFor(parsedRow(2, "SKU-BAD", raw));

        ProductImportUseCase.PreviewRow preview = service.preview("products.xlsx", new byte[]{1}).rows().get(0);
        assertFalse(preview.valid());
        assertEquals(List.of("active is invalid"), preview.errors());
        assertEquals(raw, preview.active());

        ProductImportUseCase.ConfirmResult confirm = service.confirmFile("products.xlsx", new byte[]{1});
        assertEquals(0, confirm.createdRows());
        assertEquals(List.of("active is invalid"), confirm.rows().get(0).errors());
        assertFalse(productRepository.existsBySkuIgnoreCase("SKU-BAD"));
    }

    @Test
    void previewKeepsTheInterpretedStateWhenTheRowFailsForAnotherReason() {
        seedInactiveCategoryAndUnit();

        ProductImportUseCase.PreviewRow preview = importServiceFor(parsedRow(2, "SKU-OTHER", "no"))
                .preview("products.xlsx", new byte[]{1}).rows().get(0);

        assertFalse(preview.valid());
        assertFalse(preview.errors().contains("active is invalid"));
        assertEquals("false", preview.active());
    }

    @Test
    void mixedFileCreatesEachValidRowWithItsOwnState() {
        seedActiveCategoryAndUnit();

        ProductImportUseCase.ConfirmResult confirm = importServiceFor(
                parsedRow(2, "MIX-ON", "si"), parsedRow(3, "MIX-BAD", "quizas"),
                parsedRow(4, "MIX-OFF", "no"), parsedRow(5, "MIX-EMPTY", null)
        ).confirmFile("products.xlsx", new byte[]{1});

        assertEquals(3, confirm.createdRows());
        assertEquals(1, confirm.rejectedRows());
        assertEquals(List.of(true, false, true), confirm.rows().stream()
                .filter(ProductImportUseCase.ConfirmRowResult::created)
                .map(row -> productRepository.findById(row.productId()).orElseThrow().active()).toList());
    }

    @Test
    void reimportWithTheOppositeStateNeverChangesExistingProducts() {
        seedActiveCategoryAndUnit();
        ProductImportUseCase.ConfirmResult first = importServiceFor(parsedRow(2, "RE-ON", "si"), parsedRow(3, "RE-OFF", "no"))
                .confirmFile("products.xlsx", new byte[]{1});
        assertEquals(2, first.createdRows());
        List<Product> before = first.rows().stream().map(row -> productRepository.findById(row.productId()).orElseThrow()).toList();

        ProductImportUseCase.ConfirmResult second = importServiceFor(parsedRow(2, "RE-ON", "no"), parsedRow(3, "RE-OFF", "si"))
                .confirmFile("products.xlsx", new byte[]{1});

        assertEquals(0, second.createdRows());
        second.rows().forEach(row -> assertEquals(List.of("SKU already exists"), row.errors()));
        assertEquals(before, before.stream().map(product -> productRepository.findById(product.id()).orElseThrow()).toList());
        assertEquals(List.of(true, false), before.stream().map(Product::active).toList());
    }

    @Test
    void aRowWithAProblemCellIsRejectedAndOnlyAProblemStateCellHidesItsInterpretation() {
        seedActiveCategoryAndUnit();
        ProductImportApplicationService service = importServiceFor(
                new ProductImportUseCase.ParsedRow(2, "A", null, "N", null, "Utiles", "UND", "=1+1", "no",
                        Map.of("salePrice", "contains a formula")),
                new ProductImportUseCase.ParsedRow(3, "B", null, "N", null, "Utiles", "UND", "1", "no",
                        Map.of("active", "is part of merged cells")));

        ProductImportUseCase.PreviewResult preview = service.preview("products.xlsx", new byte[]{1});

        assertEquals(0, preview.validRows());
        assertEquals(List.of("salePrice contains a formula"), preview.rows().get(0).errors());
        assertEquals("false", preview.rows().get(0).active());
        assertEquals("no", preview.rows().get(1).active());
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(delimiter = '|', value = {
            "uq_products_sku | SKU already exists",
            "uq_products_barcode_not_null | Barcode already exists"
    })
    void aUniqueKeyConflictWhileSavingRejectsOnlyThatRow(String constraint, String expected) {
        seedActiveCategoryAndUnit();
        ProductImportUseCase.ConfirmResult result = confirmFailingOnSecondRow(integrityFailure(
                "23505", "ERROR: duplicate key value violates unique constraint \"" + constraint + "\"\n  Detail: Key exists."));

        assertEquals(2, result.createdRows());
        assertEquals(List.of(expected), result.rows().get(1).errors());
    }

    @ParameterizedTest(name = "{0} {1}")
    @CsvSource(delimiter = '|', value = {
            "23505 | ERROR: duplicate key value violates unique constraint \"otra_restriccion\"",
            "23505 | ERROR: duplicate key value violates unique constraint \"otra\"\\n  Detail: Key (x)=(uq_products_sku) exists.",
            "23514 | ERROR: new row violates check constraint \"uq_products_sku\"",
            "22021 | ERROR: invalid byte sequence"
    })
    void anyOtherIntegrityFailureInterruptsTheImport(String sqlState, String message) {
        seedActiveCategoryAndUnit();
        DataIntegrityViolationException failure = integrityFailure(sqlState, message.replace("\\n", "\n"));

        assertSame(failure, assertThrows(DataIntegrityViolationException.class, () -> confirmFailingOnSecondRow(failure)));
    }

    private static DataIntegrityViolationException integrityFailure(String sqlState, String message) {
        return new DataIntegrityViolationException("could not execute statement", new SQLException(message, sqlState));
    }

    private ProductImportUseCase.ConfirmResult confirmFailingOnSecondRow(RuntimeException failure) {
        ProductUseCase products = Mockito.mock(ProductUseCase.class);
        Product saved = new Product(1L, "A", null, "N", null, 1L, 1L, BigDecimal.ONE, true, null, null, "system", "system");
        Mockito.when(products.create(Mockito.any())).thenReturn(saved).thenThrow(failure).thenReturn(saved);
        ProductImportApplicationService service = new ProductImportApplicationService(
                new FakeWorkbookPort(), productRepository, categoryRepository, unitRepository, products);
        return service.confirm(new ProductImportUseCase.ConfirmCommand(List.of("A", "B", "C").stream()
                .map(sku -> new ProductImportUseCase.ImportRowCommand(2, sku, null, "N", null, "Utiles", "UND", "1", "si"))
                .toList()));
    }

    /** En una columna de texto Excel guarda «=A1» como texto: es una formula escrita, no un identificador. */
    @Test
    void anIdentifierThatStartsWithAnEqualsSignIsRejectedAfterTrimming() {
        seedActiveCategoryAndUnit();
        ProductImportApplicationService service = importServiceFor(
                new ProductImportUseCase.ParsedRow(2, "=A1", null, "N", null, "Utiles", "UND", "1", "true"),
                new ProductImportUseCase.ParsedRow(3, "  =B1+1 ", "\u00a0=123", "N", null, "Utiles", "UND", "1", "true"),
                new ProductImportUseCase.ParsedRow(4, "A=B", "77=1", "=Nombre", null, "Utiles", "UND", "1", "true"));

        ProductImportUseCase.PreviewResult preview = service.preview("products.xlsx", new byte[]{1});

        assertEquals(List.of("SKU must not start with ="), preview.rows().get(0).errors());
        assertEquals(List.of("SKU must not start with =", "Barcode must not start with ="), preview.rows().get(1).errors());
        assertEquals(List.of(), preview.rows().get(2).errors());
        assertEquals(1, service.confirmFile("products.xlsx", new byte[]{1}).createdRows());
    }

    private static ProductImportUseCase.ParsedRow parsedRow(int rowNumber, String sku, String active) {
        return new ProductImportUseCase.ParsedRow(rowNumber, sku, null, "Synthetic", null, "Utiles", "UND", "1.00", active);
    }

    private ProductImportApplicationService importServiceFor(ProductImportUseCase.ParsedRow... rows) {
        ProductImportWorkbookPort workbook = new ProductImportWorkbookPort() {
            @Override
            public byte[] createTemplate() {
                return new byte[0];
            }

            @Override
            public List<ProductImportUseCase.ParsedRow> parse(byte[] content) {
                return List.of(rows);
            }
        };
        return new ProductImportApplicationService(workbook, productRepository, categoryRepository, unitRepository,
                new ProductApplicationService(productRepository, categoryRepository, unitRepository, new AuditUserProvider()));
    }

    private boolean persistedActive(ProductImportUseCase.ConfirmResult confirm) {
        assertEquals(1, confirm.createdRows());
        return productRepository.findById(confirm.rows().get(0).productId()).orElseThrow().active();
    }

    private void seedActiveCategoryAndUnit() {
        categoryRepository.save(new Category(null, "Utiles", null, true, null, null, "system", "system"));
        unitRepository.save(new Unit(null, "UND", "Unidad", QuantityPolicy.WHOLE, true, null, null, "system", "system"));
    }

    private void seedInactiveCategoryAndUnit() {
        categoryRepository.save(new Category(null, "Utiles", null, false, null, null, "system", "system"));
        unitRepository.save(new Unit(null, "UND", "Unidad", QuantityPolicy.WHOLE, false, null, null, "system", "system"));
    }

    private static class FakeWorkbookPort implements ProductImportWorkbookPort {
        @Override
        public byte[] createTemplate() {
            return new byte[]{1, 2, 3};
        }

        @Override
        public List<ProductImportUseCase.ParsedRow> parse(byte[] content) {
            if (content[0] == 1) {
                return List.of(new ProductImportUseCase.ParsedRow(2, "SKU-IMPORT-1", null, "Producto Importado", null, "Utiles", "UND", "12.50", "true"));
            }
            return List.of(new ProductImportUseCase.ParsedRow(2, "SKU-IMPORT-2", null, "Producto Invalido", null, "Utiles", "UND", "10", "true"));
        }
    }
}

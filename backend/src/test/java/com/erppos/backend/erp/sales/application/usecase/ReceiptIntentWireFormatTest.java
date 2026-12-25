package com.erppos.backend.erp.sales.application.usecase;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import com.fasterxml.jackson.annotation.JsonPropertyOrder;

import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * B5b-0 (preparacion compatible previa a Spring Boot 4): el texto JSON de {@link ReceiptIntent} con el que se calcula
 * {@code intent_hash = SHA-256("POS:" + quoteId + ":" + JSON)} es contrato de protocolo y no puede depender de los valores
 * por defecto del serializador.
 *
 * <p>Los literales (texto, bytes UTF-8, hash y JSONB almacenado) son fixtures heredados: se generaron ejecutando la linea
 * base anterior (Spring Boot 3.5.16, Jackson 2.21.10, {@code ReceiptIntent} sin orden explicito) con el {@code ObjectMapper}
 * de Spring Boot y leyendo el JSONB que PostgreSQL 16 devuelve para ese texto. No se derivan del codigo bajo prueba.
 *
 * <p>B5b-1 (Spring Boot 4.2.1, Jackson 3.1.10): {@link #JACKSON3_DEFAULTS} es el {@code JsonMapper} real de Jackson 3 con sus
 * valores por defecto (los fixtures se generaron con Jackson 2.21.10 y no cambian). {@link #ALPHABETICAL} es el PEOR CASO: orden
 * alfabetico activado y {@code SORT_CREATOR_PROPERTIES_FIRST} desactivado; sin esa segunda opcion Jackson 3.1.10 conserva el orden
 * del constructor de un {@code record} aunque se ordene alfabeticamente (verificado con una sonda sobre los jar reales).
 */
class ReceiptIntentWireFormatTest {

    record LegacyFixture(String name, ReceiptIntent intent, String text, String utf8Hex, String hash, String storedJsonb) {
        @Override
        public String toString() {
            return name;
        }
    }

    /** Mismo tipo de propiedades que {@link ReceiptIntent}, sin orden explicito: control de que la simulacion es efectiva. */
    record UnpinnedIntent(String receiptType, Object payload) {}

    /** Orden explicito INVERSO: control de que {@code @JsonPropertyOrder} tiene efecto real en Jackson 3. */
    @JsonPropertyOrder({"payload", "receiptType"})
    record InvertedIntent(String receiptType, Object payload) {}

    private static final ObjectMapper JACKSON3_DEFAULTS = JsonMapper.builder().build();
    private static final ObjectMapper ALPHABETICAL = JsonMapper.builder().enable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
            .disable(MapperFeature.SORT_CREATOR_PROPERTIES_FIRST).build();

    static List<LegacyFixture> legacyFixtures() {
        return List.of(
                new LegacyFixture("TICKET",
                        new ReceiptIntent("TICKET", null),
                        "{\"receiptType\":\"TICKET\",\"payload\":null}",
                        "7b227265636569707454797065223a225449434b4554222c227061796c6f6164223a6e756c6c7d",
                        "2945b8b75a979aec80c9ea683c297e7697836a4b633336222904888a4c26e662",
                        "{\"payload\": null, \"receiptType\": \"TICKET\"}"),
                new LegacyFixture("RECEIPT with identity",
                        new ReceiptIntent("RECEIPT", new ReceiptIntent.Payload("RECEIPT", 990001L, "Cliente Sintetico", "12345678")),
                        "{\"receiptType\":\"RECEIPT\",\"payload\":{\"documentType\":\"RECEIPT\",\"billingSeriesId\":990001,"
                                + "\"customerName\":\"Cliente Sintetico\",\"customerDocument\":\"12345678\"}}",
                        "7b227265636569707454797065223a2252454345495054222c227061796c6f6164223a7b22646f63756d656e7454797065223a22"
                                + "52454345495054222c2262696c6c696e675365726965734964223a3939303030312c22637573746f6d65724e616d65223a22"
                                + "436c69656e74652053696e74657469636f222c22637573746f6d6572446f63756d656e74223a223132333435363738227d7d",
                        "630a34916911602e49b4b0c89ec8c32a6c6e474c99b05c6b1e62b634caed1cad",
                        "{\"payload\": {\"customerName\": \"Cliente Sintetico\", \"documentType\": \"RECEIPT\", \"billingSeriesId\": 990001, "
                                + "\"customerDocument\": \"12345678\"}, \"receiptType\": \"RECEIPT\"}"),
                new LegacyFixture("INVOICE with non-ASCII and escaped quotes",
                        new ReceiptIntent("INVOICE", new ReceiptIntent.Payload("INVOICE", 990002L,
                                "Empresa Sint\u00e9tica \"\u00d1and\u00fa\" S.A.C.", "20123456789")),
                        "{\"receiptType\":\"INVOICE\",\"payload\":{\"documentType\":\"INVOICE\",\"billingSeriesId\":990002,"
                                + "\"customerName\":\"Empresa Sint\u00e9tica \\\"\u00d1and\u00fa\\\" S.A.C.\",\"customerDocument\":\"20123456789\"}}",
                        "7b227265636569707454797065223a22494e564f494345222c227061796c6f6164223a7b22646f63756d656e7454797065223a22"
                                + "494e564f494345222c2262696c6c696e675365726965734964223a3939303030322c22637573746f6d65724e616d65223a22"
                                + "456d70726573612053696e74c3a974696361205c22c391616e64c3ba5c2220532e412e432e222c22637573746f6d6572446f"
                                + "63756d656e74223a223230313233343536373839227d7d",
                        "fe1996e027bb236623fdf3f1d4559f80c8fc45d314a7a890ee7e32d0334566c2",
                        "{\"payload\": {\"customerName\": \"Empresa Sint\u00e9tica \\\"\u00d1and\u00fa\\\" S.A.C.\", \"documentType\": \"INVOICE\", "
                                + "\"billingSeriesId\": 990002, \"customerDocument\": \"20123456789\"}, \"receiptType\": \"INVOICE\"}"),
                new LegacyFixture("RECEIPT without identity (explicit nulls)",
                        new ReceiptIntent("RECEIPT", new ReceiptIntent.Payload("RECEIPT", 990001L, null, null)),
                        "{\"receiptType\":\"RECEIPT\",\"payload\":{\"documentType\":\"RECEIPT\",\"billingSeriesId\":990001,"
                                + "\"customerName\":null,\"customerDocument\":null}}",
                        "7b227265636569707454797065223a2252454345495054222c227061796c6f6164223a7b22646f63756d656e7454797065223a22"
                                + "52454345495054222c2262696c6c696e675365726965734964223a3939303030312c22637573746f6d65724e616d65223a6e"
                                + "756c6c2c22637573746f6d6572446f63756d656e74223a6e756c6c7d7d",
                        "9eea271f5601ad2448474df57de9d7568059a02102885b6033c6672f93350d27",
                        "{\"payload\": {\"customerName\": null, \"documentType\": \"RECEIPT\", \"billingSeriesId\": 990001, "
                                + "\"customerDocument\": null}, \"receiptType\": \"RECEIPT\"}"));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("legacyFixtures")
    void theHashedTextIsByteForByteTheOneWrittenByThePreviousLineWhateverTheDefaultPropertyOrder(LegacyFixture fixture) throws Exception {
        for (ObjectMapper mapper : List.of(JACKSON3_DEFAULTS, ALPHABETICAL)) {
            String text = mapper.writeValueAsString(fixture.intent());
            String which = fixture.name() + " / " + (mapper == ALPHABETICAL ? "worst case: alphabetical, creator order off" : "Jackson 3 defaults");
            assertEquals(fixture.text(), text, which + ": exact text");
            assertEquals(fixture.utf8Hex(), HexFormat.of().formatHex(text.getBytes(StandardCharsets.UTF_8)), which + ": exact UTF-8 bytes");
            assertEquals(fixture.hash(), sha256("POS:null:" + text), which + ": intent_hash of the previous line");
        }
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("legacyFixtures")
    void theJsonbStoredByThePreviousLineIsReadBackAsTheSameIntent(LegacyFixture fixture) throws Exception {
        assertEquals(fixture.intent(), JACKSON3_DEFAULTS.readValue(fixture.storedJsonb(), ReceiptIntent.class));
        assertEquals(fixture.intent(), ALPHABETICAL.readValue(fixture.storedJsonb(), ReceiptIntent.class));
        assertEquals(fixture.intent(), JACKSON3_DEFAULTS.readValue(fixture.text(), ReceiptIntent.class));
    }

    @Test
    void theAlphabeticalSimulationReallyReordersAnIntentWithoutExplicitOrder() throws Exception {
        // Control negativo del propio arnes: sin orden explicito, el mismo mapper emite otro texto y, por tanto, otro hash.
        String unpinned = ALPHABETICAL.writeValueAsString(new UnpinnedIntent("TICKET", null));
        assertEquals("{\"payload\":null,\"receiptType\":\"TICKET\"}", unpinned);
        assertEquals("{\"receiptType\":\"TICKET\",\"payload\":null}", JACKSON3_DEFAULTS.writeValueAsString(new UnpinnedIntent("TICKET", null)));
        assertNotEquals("2945b8b75a979aec80c9ea683c297e7697836a4b633336222904888a4c26e662", sha256("POS:null:" + unpinned));
    }

    @Test
    void jackson3KeepsTheCreatorOrderOfRecordsByDefaultButAnExplicitOrderIsStillHonoured() throws Exception {
        // Hechos de la linea Jackson 3 en uso (B5b-1), comprobados y no supuestos: el orden alfabetico esta activo por defecto,
        // pero los parametros del constructor de un record van primero; la anotacion manda sobre ambos.
        assertTrue(JACKSON3_DEFAULTS.isEnabled(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY));
        assertTrue(JACKSON3_DEFAULTS.isEnabled(MapperFeature.SORT_CREATOR_PROPERTIES_FIRST));
        assertEquals("{\"payload\":null,\"receiptType\":\"TICKET\"}", JACKSON3_DEFAULTS.writeValueAsString(new InvertedIntent("TICKET", null)));
        assertEquals("{\"payload\":null,\"receiptType\":\"TICKET\"}", ALPHABETICAL.writeValueAsString(new InvertedIntent("TICKET", null)));
    }

    private static String sha256(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }
}

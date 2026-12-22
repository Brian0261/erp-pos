package com.erppos.backend.integration;

import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Serie fiscal sintetica libre y repetible. Las pruebas desactivan sus series en lugar de borrarlas (los documentos las referencian), asi que
 * las inactivas siguen ocupando {@code uq_billing_series_doc_type_series_environment}: un nombre al azar podia repetirse entre ejecuciones.
 */
final class SyntheticBillingSeries {
    private SyntheticBillingSeries() {}

    /** Mayor nombre {@code [BF][A-F][0-9A-F]{2}} sin usar, activa o inactiva. Las series literales de las pruebas empiezan por digito. */
    static String nextFree(JdbcTemplate jdbc, String documentType, String environment) {
        var free = jdbc.queryForList("""
                select c.series from (select ? || upper(to_hex(n)) as series from generate_series(x'A00'::int, x'FFF'::int) n) c
                 where not exists (select 1 from billing_series b where b.document_type=? and b.environment=? and b.series=c.series)
                 order by c.series desc limit 1""", String.class, documentType.equals("RECEIPT") ? "B" : "F", documentType, environment);
        if (free.isEmpty()) throw new IllegalStateException("Sin series sinteticas libres para " + documentType + "/" + environment);
        return free.get(0);
    }
}

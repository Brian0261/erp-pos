package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.annotation.Annotation;
import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.List;

import javax.sql.DataSource;

import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;

import com.zaxxer.hikari.HikariDataSource;

/**
 * CI-RESILIENCE-2A-OBS-RETIRE: comprobaciones compartidas por los dos guardias del presupuesto de conexiones PostgreSQL
 * (servidor HTTP y servidor de sesiones). Leen el estado efectivo (pool real y servidor real); no calculan una formula
 * aislada.
 *
 * <p>Modelo (el detalle y las mediciones estan en docs/qa/CI_RESILIENCE_2A_OBS_RETIRE_QA.md): cada contexto Spring en
 * cache posee un pool propio y {@code minimum-idle} NO limita el total, solo lo que el pool conserva en reposo. La
 * capacidad teorica sigue siendo {@code contextos x 10}; lo que acota el uso real es que un contexto inactivo conserva 2
 * conexiones y devuelve el resto tras {@value #IDLE_TIMEOUT_MILLIS} ms ociosas (ciclo de mantenimiento de HikariCP: hasta
 * 30 s mas). Por eso el guardia mide el servidor real y exige un margen minimo de {@value #MINIMUM_FREE_CONNECTIONS}
 * conexiones utilizables, no una cota aritmetica.
 */
final class HikariConnectionBudget {

    /** Maximo del pool: valor por defecto de la biblioteca, el mismo que usa produccion. No se reduce ni se eleva. */
    static final int MAXIMUM_POOL_SIZE = 10;
    /** Conexiones que conserva un pool ocioso. */
    static final int MINIMUM_IDLE = 2;
    static final long IDLE_TIMEOUT_MILLIS = 10_000L;
    /** Margen minimo de conexiones utilizables que debe conservar el servidor compartido. */
    static final int MINIMUM_FREE_CONNECTIONS = 20;

    private static final List<String> CONTEXT_ALTERING_PACKAGES = List.of(
            "org.springframework.test.context.bean.override", "org.springframework.boot.test.mock.mockito");

    private HikariConnectionBudget() {
    }

    /** Configuracion efectiva del pool del contexto compartido: maximo productivo intacto y reposo reducido. */
    static void assertEffectiveSharedPool(DataSource dataSource, Environment environment) throws Exception {
        HikariDataSource pool = dataSource.unwrap(HikariDataSource.class);
        assertEquals(10, new com.zaxxer.hikari.HikariConfig().getMaximumPoolSize(), "library default pool size (productive)");
        assertNull(environment.getProperty("spring.datasource.hikari.maximum-pool-size"),
                "the shared suites keep the library maximum: it is neither lowered nor raised by test configuration");
        assertEquals(MAXIMUM_POOL_SIZE, pool.getMaximumPoolSize());
        assertEquals(MINIMUM_IDLE, pool.getMinimumIdle(), "an idle pool keeps 2 connections, not as many as its maximum");
        assertEquals(IDLE_TIMEOUT_MILLIS, pool.getIdleTimeout(),
                "HikariCP resets an idle timeout below 10 s to its 10 minute default, which would keep the surplus");
        assertEquals(Integer.toString(MINIMUM_IDLE), environment.getProperty("spring.datasource.hikari.minimum-idle"));
        assertEquals(Long.toString(IDLE_TIMEOUT_MILLIS), environment.getProperty("spring.datasource.hikari.idle-timeout"));
    }

    /**
     * Estado real del servidor: con TODOS los pools vivos de la JVM contados, quedan al menos
     * {@value #MINIMUM_FREE_CONNECTIONS} conexiones utilizables por un cliente sin privilegios (se descuentan las reservadas
     * para superusuario, aunque el actor de las suites sea superusuario).
     */
    static void assertServerMargin(JdbcTemplate jdbc) {
        Integer maxConnections = jdbc.queryForObject("select current_setting('max_connections')::int", Integer.class);
        Integer reserved = jdbc.queryForObject("select current_setting('superuser_reserved_connections')::int", Integer.class);
        Integer clients = jdbc.queryForObject("select count(*)::int from pg_stat_activity where backend_type = 'client backend'", Integer.class);
        assertTrue(maxConnections != null && reserved != null && clients != null);
        int usable = maxConnections - reserved;
        assertTrue(clients <= usable - MINIMUM_FREE_CONNECTIONS,
                "connection budget exhausted: clients=" + clients + " usable=" + usable + " required free=" + MINIMUM_FREE_CONNECTIONS);
    }

    /**
     * Un guardia que alterara su contexto (propiedades, beans simulados, importaciones, perfiles o reinicio) crearia un
     * contexto exclusivo con su propio pool, justo lo que este presupuesto evita.
     */
    static void assertSharesTheBaseContext(Class<?> guard) {
        assertEquals(List.of(), Arrays.stream(guard.getDeclaredAnnotations()).map(Annotation::annotationType).map(Class::getName).toList(),
                "the guard declares no context-altering annotation");
        for (Field field : guard.getDeclaredFields()) {
            for (Annotation annotation : field.getDeclaredAnnotations()) {
                String name = annotation.annotationType().getName();
                assertTrue(CONTEXT_ALTERING_PACKAGES.stream().noneMatch(name::startsWith), field.getName() + " would create an exclusive context: " + name);
            }
        }
        assertEquals(List.of(), Arrays.stream(guard.getDeclaredClasses()).toList(), "no nested test configuration");
    }
}

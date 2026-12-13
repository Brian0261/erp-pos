package com.erppos.backend.integration;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * CI-RESILIENCE-2A-OBS-RETIRE: guardia del presupuesto de conexiones del servidor PostgreSQL compartido por las pruebas HTTP.
 * Reutiliza el contexto de su base (sin anotaciones propias): no agrega un pool exclusivo.
 */
class HttpSuiteConnectionBudgetIntegrationTest extends AbstractHttpIntegrationTest {

    @Autowired private DataSource dataSource;
    @Autowired private Environment environment;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void theSharedPoolKeepsTheProductiveMaximumAndAReducedIdleBudget() throws Exception {
        HikariConnectionBudget.assertEffectiveSharedPool(dataSource, environment);
    }

    @Test
    void theSharedServerKeepsTheRequiredFreeConnectionsWithEveryLivePoolCounted() {
        HikariConnectionBudget.assertServerMargin(jdbc);
    }

    @Test
    void theGuardReusesTheSharedContextOfItsBase() {
        HikariConnectionBudget.assertSharesTheBaseContext(getClass());
    }
}

package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.infrastructure.session.JdbcAuthSessionStore;
import com.erppos.backend.erp.security.infrastructure.session.PersistenceFailureClassifier;
import com.erppos.backend.erp.security.infrastructure.session.SessionSecurityProperties;

/** Clasificacion de fallos del almacen: indisponibilidad temporal (503) frente a defecto (500). */
class AuthSessionStoreFailureIntegrationTest extends AbstractSessionIntegrationTest {

    @Test
    void unreachableDatabaseIsTransientUnavailability() {
        DriverManagerDataSource dead = new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:1/none?connectTimeout=1", "u", "p");
        JdbcAuthSessionStore store = new JdbcAuthSessionStore(dead, new org.springframework.jdbc.datasource.DataSourceTransactionManager(dead), clock, policy, new SessionSecurityProperties());
        assertThrows(SessionStoreUnavailableException.class, () -> store.find(UUID.randomUUID()));
        assertThrows(SessionStoreUnavailableException.class, () -> SessionTestSupport.create(store, UUID.randomUUID(), 0));
        assertThrows(SessionStoreUnavailableException.class, () -> store.revoke(UUID.randomUUID(), UUID.randomUUID()));
        assertThrows(SessionStoreUnavailableException.class, () -> store.touch(UUID.randomUUID()));
    }

    @Test
    void schemaDefectIsNeverClassifiedAsUnavailability() throws Exception {
        String database = "s1c_empty_" + UUID.randomUUID().toString().replace("-", "");
        try (Connection admin = java.sql.DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
             Statement statement = admin.createStatement()) {
            statement.execute("create database " + database);
        }
        String url = POSTGRES.getJdbcUrl().replaceFirst("/[^/?]+(\\?|$)", "/" + database + "$1");
        DriverManagerDataSource bare = new DriverManagerDataSource(url, POSTGRES.getUsername(), POSTGRES.getPassword());
        JdbcAuthSessionStore store = new JdbcAuthSessionStore(bare, new org.springframework.jdbc.datasource.DataSourceTransactionManager(bare),
                clock, policy, new SessionSecurityProperties());
        // Sin migraciones: tabla inexistente (42P01) => defecto, 500; nunca 503 ni 401.
        assertThrows(BadSqlGrammarException.class, () -> store.find(UUID.randomUUID()));
    }

    @Test
    void sqlStateAndSpringExceptionClassification() {
        for (String state : new String[]{"08006", "08001", "53300", "55P03", "57014", "57P01", "40001", "40P01"}) {
            assertTrue(PersistenceFailureClassifier.isTransient(new SQLException("synthetic", state)), state);
        }
        for (String state : new String[]{"42P01", "42601", "23505", "23514", "22P02", "XX000", "42501"}) {
            assertFalse(PersistenceFailureClassifier.isTransient(new SQLException("synthetic", state)), state);
        }
        assertTrue(PersistenceFailureClassifier.isTransient(new DataAccessResourceFailureException("x")));
        assertTrue(PersistenceFailureClassifier.isTransient(new QueryTimeoutException("x")));
        assertTrue(PersistenceFailureClassifier.isTransient(new RuntimeException("wrapper", new SQLException("x", "08006"))));
        assertFalse(PersistenceFailureClassifier.isTransient(new IllegalStateException("defect")));
    }
}

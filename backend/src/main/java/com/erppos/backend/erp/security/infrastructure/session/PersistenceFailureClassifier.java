package com.erppos.backend.erp.security.infrastructure.session;

import java.sql.SQLException;
import java.sql.SQLRecoverableException;
import java.sql.SQLTransientException;

import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.transaction.CannotCreateTransactionException;

/**
 * Distingue indisponibilidad temporal del almacen (503) de defectos (500). Los SQLSTATE considerados transitorios:
 * clase 08 (conexion), 53 (recursos), 55P03 (lock_timeout), 57014 (cancelacion/timeout), 57P (apagado/arranque),
 * 40001 y 40P01 (serializacion/deadlock). Un defecto de gramatica, restriccion o mapeo nunca es transitorio.
 */
public final class PersistenceFailureClassifier {

    private static final int MAX_CAUSE_DEPTH = 16;

    private PersistenceFailureClassifier() {
    }

    public static boolean isTransient(Throwable error) {
        Throwable current = error;
        for (int depth = 0; current != null && depth < MAX_CAUSE_DEPTH; depth++) {
            if (current instanceof TransientDataAccessException
                    || current instanceof DataAccessResourceFailureException
                    || current instanceof CannotGetJdbcConnectionException
                    || current instanceof CannotCreateTransactionException
                    || current instanceof QueryTimeoutException
                    || current instanceof SQLTransientException
                    || current instanceof SQLRecoverableException) {
                return true;
            }
            if (current instanceof SQLException sql && isTransientState(sql.getSQLState())) {
                return true;
            }
            current = current.getCause() == current ? null : current.getCause();
        }
        return false;
    }

    static boolean isTransientState(String sqlState) {
        if (sqlState == null || sqlState.length() < 2) {
            return false;
        }
        return sqlState.startsWith("08")
                || sqlState.startsWith("53")
                || sqlState.startsWith("57P")
                || "55P03".equals(sqlState)
                || "57014".equals(sqlState)
                || "40001".equals(sqlState)
                || "40P01".equals(sqlState);
    }
}

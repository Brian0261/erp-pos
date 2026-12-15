package com.erppos.backend.erp.security.application.port;

import java.time.Duration;

/** Puerto de contabilidad durable de intentos de login autorizados (compartida entre instancias; PostgreSQL). */
public interface LoginThrottleStore {

    /**
     * Evalua y, si procede, contabiliza UN intento en los tres ambitos (cuenta, cuenta+origen, origen) en una
     * transaccion corta: INSERT ... ON CONFLICT DO NOTHING y SELECT ... FOR UPDATE siempre en orden (ambito, cubeta);
     * el instante se captura DESPUES de los locks. Un rechazo no incrementa ningun ambito y nunca reinicia ventanas.
     *
     * @throws SessionStoreUnavailableException si no puede acreditarse la decision (fail-closed; sin efectos de login)
     */
    Decision attempt(int accountBucket, int accountSourceBucket, int sourceBucket);

    Decision attemptSensitive(int accountBucket, int accountSourceBucket, int sourceBucket);

    int deleteStale(java.time.Instant cutoff, int batchSize);

    enum Scope { ACCOUNT, ACCOUNT_SOURCE, SOURCE }

    record Decision(boolean allowed, Duration retryAfter, Scope blockedScope) {
        public static Decision allow() {
            return new Decision(true, null, null);
        }

        public static Decision deny(Duration retryAfter, Scope scope) {
            return new Decision(false, retryAfter, scope);
        }
    }
}

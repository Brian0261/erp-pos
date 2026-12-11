package com.erppos.backend.erp.security.infrastructure.session;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.erppos.backend.erp.security.application.port.AuthSessionStore;

/**
 * Mantenimiento periodico y acotado (sin infraestructura externa). Cada lote es una transaccion independiente con
 * SKIP LOCKED, de modo que es seguro con varias instancias. No borra sesiones activas: solo las vencidas hace mas
 * de la retencion. Si hay mas elegibles que {@code batchSize * maxBatches} queda backlog, que se reporta;
 * la retencion maxima no se garantiza ante fallos prolongados o volumen superior a la capacidad de limpieza.
 */
@Component
@ConditionalOnProperty(name = "app.security.session.cleanup.enabled", havingValue = "true", matchIfMissing = true)
public class AuthSessionCleanupJob {

    private static final Logger LOGGER = LoggerFactory.getLogger("security.maintenance");
    private static final int BACKLOG_CAP = 100_000;

    private final AuthSessionStore store;
    private final SessionMaintenancePolicy policy;
    private final Clock clock;
    private final AtomicReference<CleanupReport> lastReport = new AtomicReference<>();

    public AuthSessionCleanupJob(AuthSessionStore store, SessionMaintenancePolicy policy, Clock clock) {
        this.store = store;
        this.policy = policy;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "${app.security.session.cleanup.interval:PT1H}",
            initialDelayString = "${app.security.session.cleanup.interval:PT1H}")
    public void scheduledRun() {
        try {
            runOnce();
        } catch (RuntimeException ex) {
            // Se reintenta en la siguiente ejecucion; sin trazas con datos de sesion.
            LOGGER.warn("auth session cleanup failed: {}", ex.getClass().getSimpleName());
        }
    }

    public CleanupReport runOnce() {
        Instant now = clock.instant();
        Instant sessionCutoff = now.minus(policy.sessionRetention());
        Instant eventCutoff = now.minus(policy.eventRetention());
        int sessions = deleteAll(true, sessionCutoff);
        int events = deleteAll(false, eventCutoff);
        AuthSessionStore.CleanupBacklog backlog = store.backlog(sessionCutoff, eventCutoff, BACKLOG_CAP);
        CleanupReport report = new CleanupReport(sessions, events, backlog.eligibleSessions(), backlog.eligibleEvents(),
                backlog.oldestSessionLag());
        lastReport.set(report);
        LOGGER.info("auth session cleanup deletedSessions={} deletedEvents={} pendingSessions={} pendingEvents={} oldestPendingLagSeconds={}",
                sessions, events, report.pendingSessions(), report.pendingEvents(), report.oldestPendingLag().toSeconds());
        if (report.pendingSessions() > 0 || report.pendingEvents() > 0) {
            LOGGER.warn("auth session cleanup backlog remains after bounded run");
        }
        return report;
    }

    public CleanupReport lastReport() {
        return lastReport.get();
    }

    private int deleteAll(boolean sessions, Instant cutoff) {
        int total = 0;
        for (int batch = 0; batch < policy.maxBatches(); batch++) {
            int deleted = sessions
                    ? store.deleteExpiredSessions(cutoff, policy.batchSize())
                    : store.deleteOldSecurityEvents(cutoff, policy.batchSize());
            total += deleted;
            if (deleted < policy.batchSize()) {
                break;
            }
        }
        return total;
    }

    public record CleanupReport(int deletedSessions, int deletedEvents, long pendingSessions, long pendingEvents,
                                Duration oldestPendingLag) {
    }
}

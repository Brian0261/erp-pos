package com.erppos.backend.erp.security.infrastructure.throttle;

import java.time.Clock;
import java.time.Instant;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.erppos.backend.erp.security.application.port.LoginThrottleStore;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;

/**
 * Limpieza acotada de filas del throttle con ventana vencida hace mas de dos ventanas. El espacio de cubetas es cerrado
 * (la tabla no puede superar 393 216 filas), por lo que el backlog tiene techo; cada lote es una transaccion
 * independiente con SKIP LOCKED y es seguro con varias instancias.
 */
@Component
@ConditionalOnProperty(name = "app.security.session.cleanup.enabled", havingValue = "true", matchIfMissing = true)
public class LoginThrottleCleanupJob {

    private static final Logger LOGGER = LoggerFactory.getLogger("security.maintenance");
    private static final int BATCH = 500;
    private static final int MAX_BATCHES = 20;

    private final LoginThrottleStore store;
    private final AuthSecuritySettings settings;
    private final Clock clock;

    public LoginThrottleCleanupJob(LoginThrottleStore store, AuthSecuritySettings settings, Clock clock) {
        this.store = store;
        this.settings = settings;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "${app.security.session.cleanup.interval:PT1H}",
            initialDelayString = "${app.security.session.cleanup.interval:PT1H}")
    public void scheduledRun() {
        try {
            runOnce();
        } catch (RuntimeException ex) {
            LOGGER.warn("login throttle cleanup failed: {}", ex.getClass().getSimpleName());
        }
    }

    public int runOnce() {
        Instant cutoff = clock.instant().minus(settings.window().multipliedBy(2));
        int total = 0;
        for (int i = 0; i < MAX_BATCHES; i++) {
            int deleted = store.deleteStale(cutoff, BATCH);
            total += deleted;
            if (deleted < BATCH) {
                break;
            }
        }
        LOGGER.info("login throttle cleanup deletedRows={}", total);
        return total;
    }
}

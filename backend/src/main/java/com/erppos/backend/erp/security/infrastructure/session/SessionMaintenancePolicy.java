package com.erppos.backend.erp.security.infrastructure.session;

import java.time.Duration;

/** Politica de retencion y limpieza acotada. Una configuracion invalida impide arrancar. */
public record SessionMaintenancePolicy(
        Duration interval,
        int batchSize,
        int maxBatches,
        Duration sessionRetention,
        Duration eventRetention
) {

    public SessionMaintenancePolicy {
        require(interval != null && interval.compareTo(Duration.ofMinutes(5)) >= 0 && interval.compareTo(Duration.ofHours(24)) <= 0,
                "cleanup interval must be between 5 minutes and 24 hours");
        require(batchSize >= 1 && batchSize <= 5000, "cleanup batch size must be between 1 and 5000");
        require(maxBatches >= 1 && maxBatches <= 1000, "cleanup max batches must be between 1 and 1000");
        require(sessionRetention != null && sessionRetention.compareTo(Duration.ofDays(7)) >= 0,
                "session retention must be at least 7 days");
        require(eventRetention != null && eventRetention.compareTo(Duration.ofDays(30)) >= 0,
                "security event retention must be at least 30 days");
    }

    private static void require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalStateException("Invalid session maintenance configuration: " + message);
        }
    }
}

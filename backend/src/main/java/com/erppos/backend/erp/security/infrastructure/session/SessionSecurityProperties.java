package com.erppos.backend.erp.security.infrastructure.session;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * Configuracion de sesion y mantenimiento (prefijo {@code app.security.session}). La expiracion absoluta es
 * {@code absolute-timeout} (SESSION_ABSOLUTE_TIMEOUT, 15-60 min). La validacion ocurre en
 * {@link com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy} y {@link SessionMaintenancePolicy}.
 */
@Component
@ConfigurationProperties(prefix = "app.security.session")
public class SessionSecurityProperties {

    private Duration absoluteTimeout = Duration.ofMinutes(60);
    private Duration idleTimeout = Duration.ofMinutes(15);
    private Duration touchInterval = Duration.ofSeconds(60);
    private int maxSessionsPerWindow = 60;
    private Duration quotaWindow = Duration.ofHours(1);
    private Duration lockTimeout = Duration.ofSeconds(2);
    private Duration queryTimeout = Duration.ofSeconds(5);
    /** El touch se ejecuta fuera de la peticion en un ejecutor acotado; false solo para pruebas deterministas. */
    private boolean touchAsync = true;
    private final Cleanup cleanup = new Cleanup();

    public Duration getAbsoluteTimeout() { return absoluteTimeout; }
    public void setAbsoluteTimeout(Duration absoluteTimeout) { this.absoluteTimeout = absoluteTimeout; }
    public Duration getIdleTimeout() { return idleTimeout; }
    public void setIdleTimeout(Duration idleTimeout) { this.idleTimeout = idleTimeout; }
    public Duration getTouchInterval() { return touchInterval; }
    public void setTouchInterval(Duration touchInterval) { this.touchInterval = touchInterval; }
    public int getMaxSessionsPerWindow() { return maxSessionsPerWindow; }
    public void setMaxSessionsPerWindow(int maxSessionsPerWindow) { this.maxSessionsPerWindow = maxSessionsPerWindow; }
    public Duration getQuotaWindow() { return quotaWindow; }
    public void setQuotaWindow(Duration quotaWindow) { this.quotaWindow = quotaWindow; }
    public Duration getLockTimeout() { return lockTimeout; }
    public void setLockTimeout(Duration lockTimeout) { this.lockTimeout = lockTimeout; }
    public Duration getQueryTimeout() { return queryTimeout; }
    public void setQueryTimeout(Duration queryTimeout) { this.queryTimeout = queryTimeout; }
    public boolean isTouchAsync() { return touchAsync; }
    public void setTouchAsync(boolean touchAsync) { this.touchAsync = touchAsync; }
    public Cleanup getCleanup() { return cleanup; }

    public static class Cleanup {
        private boolean enabled = true;
        private Duration interval = Duration.ofHours(1);
        private int batchSize = 500;
        private int maxBatches = 20;
        private Duration sessionRetention = Duration.ofDays(30);
        private Duration eventRetention = Duration.ofDays(365);

        public boolean isEnabled() { return enabled; }
        public void setEnabled(boolean enabled) { this.enabled = enabled; }
        public Duration getInterval() { return interval; }
        public void setInterval(Duration interval) { this.interval = interval; }
        public int getBatchSize() { return batchSize; }
        public void setBatchSize(int batchSize) { this.batchSize = batchSize; }
        public int getMaxBatches() { return maxBatches; }
        public void setMaxBatches(int maxBatches) { this.maxBatches = maxBatches; }
        public Duration getSessionRetention() { return sessionRetention; }
        public void setSessionRetention(Duration sessionRetention) { this.sessionRetention = sessionRetention; }
        public Duration getEventRetention() { return eventRetention; }
        public void setEventRetention(Duration eventRetention) { this.eventRetention = eventRetention; }
    }
}

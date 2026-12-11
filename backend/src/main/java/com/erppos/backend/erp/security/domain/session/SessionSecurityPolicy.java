package com.erppos.backend.erp.security.domain.session;

import java.time.Duration;

/**
 * Politica de sesion de SEC-SESSION-1C. Valida sus invariantes al construirse (fail-fast al arrancar).
 *
 * <p>Absoluta durante 1C: 15-60 min (bearer persistente en localStorage hasta SEC-SESSION-1D). Inactividad
 * estrictamente menor que la absoluta. El intervalo de touch debe ser compatible con la inactividad.
 */
public record SessionSecurityPolicy(
        Duration absoluteTtl,
        Duration idleTimeout,
        Duration touchInterval,
        int maxSessionsPerWindow,
        Duration quotaWindow
) {

    public static final Duration MIN_ABSOLUTE = Duration.ofMinutes(15);
    public static final Duration MAX_ABSOLUTE = Duration.ofMinutes(60);
    public static final Duration MIN_IDLE = Duration.ofMinutes(5);
    public static final Duration MAX_IDLE = Duration.ofMinutes(60);
    public static final Duration MIN_TOUCH = Duration.ofSeconds(15);

    public SessionSecurityPolicy {
        require(absoluteTtl != null && inRange(absoluteTtl, MIN_ABSOLUTE, MAX_ABSOLUTE),
                "session absolute lifetime must be between 15 and 60 minutes");
        require(idleTimeout != null && inRange(idleTimeout, MIN_IDLE, MAX_IDLE),
                "session idle timeout must be between 5 and 60 minutes");
        require(idleTimeout.compareTo(absoluteTtl) < 0,
                "session idle timeout must be strictly lower than the absolute lifetime");
        require(touchInterval != null && touchInterval.compareTo(MIN_TOUCH) >= 0
                        && touchInterval.multipliedBy(10).compareTo(idleTimeout) <= 0,
                "session touch interval must be at least 15 seconds and at most one tenth of the idle timeout");
        require(maxSessionsPerWindow >= 1 && maxSessionsPerWindow <= 10_000,
                "session quota must be between 1 and 10000");
        require(quotaWindow != null && inRange(quotaWindow, Duration.ofMinutes(1), Duration.ofHours(24)),
                "session quota window must be between 1 minute and 24 hours");
    }

    private static boolean inRange(Duration value, Duration min, Duration max) {
        return value.compareTo(min) >= 0 && value.compareTo(max) <= 0;
    }

    private static void require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalStateException("Invalid session security configuration: " + message);
        }
    }
}

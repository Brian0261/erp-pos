package com.erppos.backend.erp.security.infrastructure.session;

import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import java.time.Clock;
import java.time.Duration;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

import com.erppos.backend.erp.security.application.DirectSessionTouchDispatcher;
import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionTouchDispatcher;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;

@Configuration
@EnableScheduling
public class SessionSecurityConfiguration {

    /** Reloj UTC unico para emision, admision, touch, revocacion y limpieza (las pruebas lo sustituyen con un @Primary controlable). */
    @Bean
    public SessionCredentialCodec sessionCredentialCodec() {
        return new SessionCredentialCodec();
    }

    @Bean
    public Clock authClock() {
        return Clock.systemUTC();
    }

    @Bean
    public SessionSecurityPolicy sessionSecurityPolicy(SessionSecurityProperties properties) {
        return new SessionSecurityPolicy(
                properties.getAbsoluteTimeout(),
                properties.getIdleTimeout(),
                properties.getTouchInterval(),
                properties.getMaxSessionsPerWindow(),
                properties.getQuotaWindow());
    }

    /**
     * Despachador del touch: conjunto deduplicado y acotado (10 000 sesiones) que un hilo vacia cada segundo en lotes de
     * 500, para que la actividad nunca espere a una escritura ni genere una escritura por peticion. Con {@code touch-async=false} (solo pruebas) corre en el hilo llamante.
     */
    @Bean
    public SessionTouchDispatcher sessionTouchDispatcher(AuthSessionStore store, SecurityAuditLogger audit,
                                                         SessionSecurityProperties properties) {
        return properties.isTouchAsync()
                ? new BufferedSessionTouchDispatcher(store, audit, 10_000, 500, Duration.ofSeconds(1))
                : new DirectSessionTouchDispatcher(store, audit);
    }

    @Bean
    public SessionMaintenancePolicy sessionMaintenancePolicy(SessionSecurityProperties properties) {
        SessionSecurityProperties.Cleanup cleanup = properties.getCleanup();
        return new SessionMaintenancePolicy(
                cleanup.getInterval(),
                cleanup.getBatchSize(),
                cleanup.getMaxBatches(),
                cleanup.getSessionRetention(),
                cleanup.getEventRetention());
    }
}

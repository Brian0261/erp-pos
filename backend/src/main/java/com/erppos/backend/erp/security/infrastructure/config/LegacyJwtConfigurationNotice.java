package com.erppos.backend.erp.security.infrastructure.config;

import java.util.List;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * Configuracion de JWT/CORS retirada en SEC-SESSION-1D. Si un entorno aun la define, se IGNORA (nunca se acepta un
 * bearer legacy ni se recupera JWT como fallback) y solo se advierte por NOMBRE: jamas se lee ni se registra el valor.
 * El runbook ordena retirar la configuracion antigua antes del despliegue real.
 */
@Component
public class LegacyJwtConfigurationNotice {

    private static final Logger LOGGER = LoggerFactory.getLogger("security.audit");
    static final List<String> OBSOLETE = List.of("JWT_SECRET", "JWT_EXPIRATION", "JWT_ISSUER", "JWT_AUDIENCE",
            "CORS_ALLOWED_ORIGINS", "app.security.jwt.secret", "app.security.jwt.expiration-ms",
            "app.security.cors.allowed-origins");

    private final Environment environment;

    public LegacyJwtConfigurationNotice(Environment environment) {
        this.environment = environment;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void warn() {
        List<String> present = OBSOLETE.stream().filter(environment::containsProperty).toList();
        if (!present.isEmpty()) {
            LOGGER.warn("event=obsolete_configuration ignored={} action=remove-before-deployment", present);
        }
    }
}

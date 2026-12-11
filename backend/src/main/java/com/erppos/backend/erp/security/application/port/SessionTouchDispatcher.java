package com.erppos.backend.erp.security.application.port;

import java.time.Instant;
import java.util.UUID;

/**
 * Puerto para registrar la actividad de una sesion admitida. La implementacion nunca bloquea al llamante ni hace
 * fallar la peticion; si no puede registrar el touch, lo omite y lo audita (la expiracion conservadora lo absorbe).
 * Deliberadamente no es un {@code java.util.concurrent.Executor} para no desplazar al ejecutor por defecto de Spring Boot.
 */
public interface SessionTouchDispatcher {

    /** {@code activityAt} es el instante en que se admitio realmente la peticion; nunca se persiste un instante posterior. */
    void touch(UUID sessionId, Instant activityAt);
}

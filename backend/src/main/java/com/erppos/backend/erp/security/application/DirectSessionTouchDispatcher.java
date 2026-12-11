package com.erppos.backend.erp.security.application;

import java.time.Instant;
import java.util.UUID;

import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionTouchDispatcher;

/** Touch en el hilo llamante (una escritura por sesion elegible). Pruebas deterministas y valor por defecto sin buffer. */
public final class DirectSessionTouchDispatcher implements SessionTouchDispatcher {

    private final AuthSessionStore store;
    private final SecurityAuditLogger audit;

    public DirectSessionTouchDispatcher(AuthSessionStore store, SecurityAuditLogger audit) {
        this.store = store;
        this.audit = audit;
    }

    @Override
    public void touch(UUID sessionId, Instant activityAt) {
        try {
            store.touch(sessionId);
        } catch (RuntimeException ex) {
            // La peticion ya fue admitida: no se reactiva ni se finge actualizacion; expiracion conservadora.
            audit.touchFailed(sessionId, ex.getClass().getSimpleName());
        }
    }
}

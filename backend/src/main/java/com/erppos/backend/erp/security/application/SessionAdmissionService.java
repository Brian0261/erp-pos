package com.erppos.backend.erp.security.application;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import com.erppos.backend.erp.security.adapter.security.ErpUserDetails;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionTouchDispatcher;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionAdmissionPolicy;
import com.erppos.backend.erp.security.domain.session.SessionRecord;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;

/**
 * Admision de una credencial opaca ya parseada: un unico SELECT (G1-G3), verificacion en tiempo constante del
 * verificador y evaluacion con el instante tomado DESPUES de leer la fila (la espera por una conexion o por el
 * resultado nunca admite una sesion vencida durante esa espera). La admision NO escribe: el touch se difiere hasta
 * que la peticion supere origen, vinculacion, CSRF y autorizacion y termine sin rechazo
 * ({@link #recordActivity(UUID, Instant)}), de modo que una peticion rechazada jamas extiende la inactividad.
 */
@Service
public class SessionAdmissionService {

    private final AuthSessionStore store;
    private final SessionSecurityPolicy policy;
    private final Clock clock;
    private final SecurityAuditLogger audit;
    private final SessionTouchDispatcher touchDispatcher;

    /** Constructor sincrono (el touch corre en el hilo llamante): pruebas unitarias deterministas. */
    public SessionAdmissionService(AuthSessionStore store, SessionSecurityPolicy policy, Clock clock,
                                   SecurityAuditLogger audit) {
        this(store, policy, clock, audit, new DirectSessionTouchDispatcher(store, audit));
    }

    @Autowired
    public SessionAdmissionService(AuthSessionStore store, SessionSecurityPolicy policy, Clock clock,
                                   SecurityAuditLogger audit, SessionTouchDispatcher touchDispatcher) {
        this.store = store;
        this.policy = policy;
        this.clock = clock;
        this.audit = audit;
        this.touchDispatcher = touchDispatcher;
    }

    public Admission admit(SessionCredentialCodec.Parsed credential) {
        Optional<SessionRecord> found = store.find(credential.sessionId());
        if (found.isEmpty()) {
            return Admission.rejected(AdmissionDecision.NOT_FOUND, false);
        }
        SessionRecord record = found.get();
        // El verificador se comprueba antes de revelar nada sobre el estado de la sesion.
        if (!SessionCredentialCodec.matches(record.credentialHash(), credential.secret())) {
            return Admission.rejected(AdmissionDecision.TOKEN_MISMATCH, false);
        }
        Instant now = clock.instant();
        AdmissionDecision decision = SessionAdmissionPolicy.evaluate(record, now, policy);
        if (decision != AdmissionDecision.ADMITTED) {
            return Admission.rejected(decision, record.replacedBy() != null);
        }
        ErpUserDetails principal = ErpUserDetails.forAdmittedSession(record.userId(), record.username(), record.email(),
                record.roles(), record.sessionId(), record.userVersion(), record.bindingId());
        return new Admission(AdmissionDecision.ADMITTED, principal, SessionCredentialCodec.csrf(credential.secret()),
                now, record.expiresAt(), SessionAdmissionPolicy.touchEligible(record, now, policy), false);
    }

    /** Registra la actividad de una peticion ya completada (nunca falla ni retrasa la peticion). */
    public void recordActivity(UUID sessionId, Instant admittedAt) {
        try {
            touchDispatcher.touch(sessionId, admittedAt);
        } catch (RuntimeException ex) {
            audit.touchFailed(sessionId, ex.getClass().getSimpleName());
        }
    }

    /**
     * Resultado de la admision. {@code ended}/{@code superseded} solo son true cuando el verificador fue acreditado
     * (nadie sin el secreto aprende el estado de una sesion). {@code csrfToken} no debe registrarse.
     */
    public record Admission(AdmissionDecision decision, ErpUserDetails principal, String csrfToken, Instant admittedAt,
                            Instant expiresAt, boolean touchEligible, boolean superseded) {
        static Admission rejected(AdmissionDecision decision, boolean superseded) {
            return new Admission(decision, null, null, null, null, false, superseded);
        }

        /** Credencial verificada pero terminada (revocada, expirada, inactiva, cuenta o version cambiadas). */
        public boolean ended() {
            return decision != AdmissionDecision.ADMITTED && decision != AdmissionDecision.NOT_FOUND
                    && decision != AdmissionDecision.TOKEN_MISMATCH;
        }

        @Override
        public String toString() {
            return "Admission[" + decision + "]";
        }
    }
}

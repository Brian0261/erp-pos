package com.erppos.backend.erp.security.application;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Optional;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import com.erppos.backend.erp.security.adapter.security.ErpUserDetails;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionTouchDispatcher;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionAdmissionPolicy;
import com.erppos.backend.erp.security.domain.session.SessionRecord;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.jwt.SessionTokenClaims;

/**
 * Admision de una credencial ya validada criptograficamente: un unico SELECT (G1-G3) y, si la actividad cuenta y
 * es elegible, un touch posterior que no participa en la decision. Sin cache positiva ni locks durante la
 * ejecucion comercial. El instante de evaluacion (y del touch) se toma DESPUES de leer la fila, de modo que la
 * espera por una conexion o por el resultado nunca admite una sesion vencida durante esa espera; una operacion ya
 * admitida legitimamente conserva su contrato vigente.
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

    public Admission admit(SessionTokenClaims claims, boolean countsAsActivity) {
        Optional<SessionRecord> found = store.find(claims.sessionId());
        if (found.isEmpty()) {
            return Admission.rejected(AdmissionDecision.NOT_FOUND);
        }
        SessionRecord record = found.get();
        if (!record.userId().equals(claims.userId())
                || !record.expiresAt().truncatedTo(ChronoUnit.SECONDS).equals(claims.expiresAt())
                || !record.createdAt().truncatedTo(ChronoUnit.SECONDS).equals(claims.issuedAt())) {
            return Admission.rejected(AdmissionDecision.TOKEN_MISMATCH);
        }
        // La vigencia se evalua con el instante posterior a la lectura: la espera de una conexion o del resultado no
        // puede admitir una sesion que expiro mientras esperaba. Sigue siendo una sola consulta y una sola lectura del reloj.
        Instant now = clock.instant();
        AdmissionDecision decision = SessionAdmissionPolicy.evaluate(record, now, policy);
        if (decision != AdmissionDecision.ADMITTED) {
            return Admission.rejected(decision);
        }
        if (countsAsActivity && SessionAdmissionPolicy.touchEligible(record, now, policy)) {
            touchQuietly(record, now);
        }
        return new Admission(AdmissionDecision.ADMITTED, ErpUserDetails.forAdmittedSession(
                record.userId(), record.username(), record.email(), record.roles(), record.sessionId(),
                record.userVersion()));
    }

    private void touchQuietly(SessionRecord record, Instant now) {
        try {
            touchDispatcher.touch(record.sessionId(), now);
        } catch (RuntimeException ex) {
            // La peticion ya fue admitida: el touch nunca la hace fallar ni la retrasa.
            audit.touchFailed(record.sessionId(), ex.getClass().getSimpleName());
        }
    }

    public record Admission(AdmissionDecision decision, ErpUserDetails principal) {
        static Admission rejected(AdmissionDecision decision) {
            return new Admission(decision, null);
        }
    }
}

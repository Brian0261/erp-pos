package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;

import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.SessionAdmissionService;
import com.erppos.backend.erp.security.application.SessionAdmissionService.Admission;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.application.port.SessionTouchDispatcher;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionRecord;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec.Issued;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec.Parsed;

/** Admision de una credencial opaca: un SELECT, verificador en tiempo constante, sin escrituras y con el instante posterior a la lectura. */
class SessionAdmissionServiceTest {

    private static final Instant NOW = Instant.parse("2030-01-01T10:00:00Z");
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final SessionSecurityPolicy policy = new SessionSecurityPolicy(Duration.ofMinutes(60), Duration.ofMinutes(15), Duration.ofSeconds(60), 60, Duration.ofHours(1));
    private final AuthSessionStore store = mock(AuthSessionStore.class);
    private final SessionAdmissionService service = new SessionAdmissionService(store, policy, clock, new SecurityAuditLogger());
    private final SessionCredentialCodec codec = new SessionCredentialCodec();
    private final Issued issued = codec.issue();
    private final UUID user = UUID.randomUUID();
    private final UUID sid = issued.sessionId();
    private final Instant created = NOW.minusSeconds(600);

    private Parsed presented() {
        return codec.parse(issued.cookieValue()).orElseThrow();
    }

    private SessionRecord record(Instant lastSeen, Instant revoked, boolean active, long userVersion) {
        return new SessionRecord(sid, user, 3, created, lastSeen, created.plus(Duration.ofMinutes(60)), revoked, "synthetic-user",
                "synthetic@invalid.test", active, userVersion, Set.of(RoleName.CAJERO), issued.credentialHash(), issued.bindingId(), null);
    }

    @Test
    void admittedPrincipalCarriesNoPasswordHashAndLiveRolesAndBinding() {
        when(store.find(sid)).thenReturn(Optional.of(record(NOW.minusSeconds(10), null, true, 3)));
        Admission admission = service.admit(presented());
        assertEquals(AdmissionDecision.ADMITTED, admission.decision());
        assertNull(admission.principal().getPassword());
        assertEquals(sid, admission.principal().getSessionId());
        assertEquals(issued.bindingId(), admission.principal().getBindingId());
        assertEquals(3, admission.principal().getSecurityVersion());
        assertEquals(Set.of(RoleName.CAJERO), admission.principal().getRoles());
        assertTrue(admission.principal().isEnabled());
        assertEquals(issued.csrfToken(), admission.csrfToken(), "the CSRF token is derived from the secret, never stored");
        assertEquals(NOW, admission.admittedAt());
    }

    @Test
    void admissionNeverWritesAndNeverTouches() {
        when(store.find(sid)).thenReturn(Optional.of(record(NOW.minusSeconds(120), null, true, 3)));
        SessionTouchDispatcher dispatcher = mock(SessionTouchDispatcher.class);
        SessionAdmissionService buffered = new SessionAdmissionService(store, policy, clock, new SecurityAuditLogger(), dispatcher);
        Admission admission = buffered.admit(presented());
        assertEquals(AdmissionDecision.ADMITTED, admission.decision());
        assertTrue(admission.touchEligible());
        verifyNoInteractions(dispatcher); // el touch solo ocurre tras superar origen, vinculacion, CSRF y autorizacion
        verify(store, never()).touch(any());
    }

    @Test
    void recordedActivityCarriesTheAdmissionInstantAndAFailureNeverPropagates() {
        SessionTouchDispatcher dispatcher = mock(SessionTouchDispatcher.class);
        SessionAdmissionService buffered = new SessionAdmissionService(store, policy, clock, new SecurityAuditLogger(), dispatcher);
        Instant admittedAt = NOW.minusSeconds(3);
        buffered.recordActivity(sid, admittedAt);
        verify(dispatcher).touch(sid, admittedAt);
        doThrow(new IllegalStateException("synthetic")).when(dispatcher).touch(sid, admittedAt);
        buffered.recordActivity(sid, admittedAt); // no lanza
    }

    @Test
    void everyRejectionReasonIsDistinctInternallyAndNeverTouches() {
        assertRejected(Optional.empty(), AdmissionDecision.NOT_FOUND);
        assertRejected(Optional.of(record(NOW.minusSeconds(120), NOW.minusSeconds(5), true, 3)), AdmissionDecision.REVOKED);
        assertRejected(Optional.of(record(NOW.minusSeconds(120), null, false, 3)), AdmissionDecision.ACCOUNT_INACTIVE);
        assertRejected(Optional.of(record(NOW.minusSeconds(120), null, true, 4)), AdmissionDecision.VERSION_STALE);
        assertRejected(Optional.of(record(NOW.minus(Duration.ofMinutes(15)), null, true, 3)), AdmissionDecision.EXPIRED_IDLE);
        verify(store, never()).touch(any());
    }

    @Test
    void aWrongSecretIsRejectedBeforeAnythingAboutTheSessionStateIsRevealed() {
        // Sesion revocada con el verificador de OTRO secreto: el rechazo es TOKEN_MISMATCH (no REVOKED) y no "ended".
        Issued other = codec.issue();
        SessionRecord row = new SessionRecord(sid, user, 3, created, NOW.minusSeconds(5), created.plus(Duration.ofMinutes(60)), NOW.minusSeconds(1),
                "u", "e", true, 3, Set.of(), other.credentialHash(), issued.bindingId(), null);
        when(store.find(sid)).thenReturn(Optional.of(row));
        Admission admission = service.admit(presented());
        assertEquals(AdmissionDecision.TOKEN_MISMATCH, admission.decision());
        assertFalse(admission.ended(), "without the secret nobody learns whether the session ended");
        assertNull(admission.principal());
    }

    @Test
    void aSupersededSessionIsEndedOnlyWhenTheSecretIsProven() {
        SessionRecord row = new SessionRecord(sid, user, 3, created, NOW.minusSeconds(5), created.plus(Duration.ofMinutes(60)), NOW.minusSeconds(1),
                "u", "e", true, 3, Set.of(), issued.credentialHash(), issued.bindingId(), UUID.randomUUID());
        when(store.find(sid)).thenReturn(Optional.of(row));
        Admission admission = service.admit(presented());
        assertEquals(AdmissionDecision.REVOKED, admission.decision());
        assertTrue(admission.ended());
        assertTrue(admission.superseded());
    }

    @Test
    void absoluteExpiryIsRejected() {
        SessionRecord expired = new SessionRecord(sid, user, 3, created.minus(Duration.ofMinutes(60)), NOW.minusSeconds(1), NOW, null, "u", "e", true, 3,
                Set.of(), issued.credentialHash(), issued.bindingId(), null);
        when(store.find(sid)).thenReturn(Optional.of(expired));
        assertEquals(AdmissionDecision.EXPIRED_ABSOLUTE, service.admit(presented()).decision());
    }

    @Test
    void storeOutagePropagatesToTheFilterClassifier() {
        when(store.find(sid)).thenThrow(new SessionStoreUnavailableException("synthetic", null));
        assertThrows(SessionStoreUnavailableException.class, () -> service.admit(presented()));
    }

    // ---------- la vigencia se evalua DESPUES de leer la fila, no antes de esperar la lectura ----------

    /** Reloj que avanza de forma determinista DENTRO de {@code store.find}: modela la espera de una conexion o de la consulta. */
    private static final class SteppingClock extends Clock {
        private final AtomicReference<Instant> now;

        SteppingClock(Instant start) {
            this.now = new AtomicReference<>(start);
        }

        void set(Instant instant) {
            now.set(instant);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now.get();
        }
    }

    private enum Limit { ABSOLUTE, IDLE }

    private static final Instant LIMIT = NOW;

    private Admission admitWhileTheReadMovesTheClock(Limit which, Instant duringTheRead) {
        // ABSOLUTE: expira en LIMIT y la inactividad no interviene. IDLE: la inactividad vence en LIMIT y la expiracion absoluta no.
        Instant createdAt = which == Limit.ABSOLUTE ? LIMIT.minus(Duration.ofMinutes(60)) : LIMIT.minus(Duration.ofMinutes(25));
        Instant lastSeen = which == Limit.ABSOLUTE ? LIMIT.minus(Duration.ofMinutes(2)) : LIMIT.minus(Duration.ofMinutes(15));
        SessionRecord row = new SessionRecord(sid, user, 3, createdAt, lastSeen, createdAt.plus(Duration.ofMinutes(60)), null,
                "synthetic-user", "synthetic@invalid.test", true, 3, Set.of(RoleName.CAJERO), issued.credentialHash(), issued.bindingId(), null);
        SteppingClock stepping = new SteppingClock(LIMIT.minusSeconds(1));
        when(store.find(sid)).thenAnswer(invocation -> {
            stepping.set(duringTheRead); // la espera por la conexion o por el resultado consume tiempo real
            return Optional.of(row);
        });
        return new SessionAdmissionService(store, policy, stepping, new SecurityAuditLogger(), mock(SessionTouchDispatcher.class)).admit(presented());
    }

    @Test
    void absoluteExpiryReachedWhileTheSessionIsFetchedIsRejectedWithoutPrincipal() {
        Admission admission = admitWhileTheReadMovesTheClock(Limit.ABSOLUTE, LIMIT);
        assertEquals(AdmissionDecision.EXPIRED_ABSOLUTE, admission.decision());
        assertNull(admission.principal());
        verify(store, never()).touch(any());
    }

    @Test
    void idleLimitReachedWhileTheSessionIsFetchedIsRejectedWithoutPrincipal() {
        Admission admission = admitWhileTheReadMovesTheClock(Limit.IDLE, LIMIT);
        assertEquals(AdmissionDecision.EXPIRED_IDLE, admission.decision());
        assertNull(admission.principal());
    }

    @Test
    void bothExpiryLimitsAreStrictAroundTheInstantTheRowIsRead() {
        for (Limit which : Limit.values()) {
            AdmissionDecision expired = which == Limit.ABSOLUTE ? AdmissionDecision.EXPIRED_ABSOLUTE : AdmissionDecision.EXPIRED_IDLE;
            Admission before = admitWhileTheReadMovesTheClock(which, LIMIT.minusNanos(1));
            assertEquals(AdmissionDecision.ADMITTED, before.decision(), which + ": one nanosecond before the limit is admitted");
            assertEquals(LIMIT.minusNanos(1), before.admittedAt(), "the admission instant is taken after the read");

            Admission at = admitWhileTheReadMovesTheClock(which, LIMIT);
            assertEquals(expired, at.decision(), which + ": exactly at the limit is rejected");
            assertNull(at.principal());

            Admission late = admitWhileTheReadMovesTheClock(which, LIMIT.plusSeconds(1));
            assertEquals(expired, late.decision(), which + ": after the limit is rejected");
            assertNull(late.principal());
        }
    }

    private void assertRejected(Optional<SessionRecord> row, AdmissionDecision expected) {
        when(store.find(sid)).thenReturn(row);
        Admission admission = service.admit(presented());
        assertEquals(expected, admission.decision());
        assertNull(admission.principal());
    }
}

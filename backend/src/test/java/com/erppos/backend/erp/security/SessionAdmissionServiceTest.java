package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.SessionAdmissionService;
import com.erppos.backend.erp.security.application.SessionAdmissionService.Admission;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionRecord;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.jwt.SessionTokenClaims;

class SessionAdmissionServiceTest {

    private static final Instant NOW = Instant.parse("2030-01-01T10:00:00Z");
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final SessionSecurityPolicy policy = new SessionSecurityPolicy(Duration.ofMinutes(60), Duration.ofMinutes(15), Duration.ofSeconds(60), 60, Duration.ofHours(1));
    private final AuthSessionStore store = mock(AuthSessionStore.class);
    private final SessionAdmissionService service = new SessionAdmissionService(store, policy, clock, new SecurityAuditLogger());
    private final UUID user = UUID.randomUUID();
    private final UUID sid = UUID.randomUUID();
    private final Instant created = NOW.minusSeconds(600);

    private SessionRecord record(Instant lastSeen, Instant revoked, boolean active, long userVersion) {
        return new SessionRecord(sid, user, 3, created, lastSeen, created.plus(Duration.ofMinutes(60)), revoked, "synthetic-user",
                "synthetic@invalid.test", active, userVersion, Set.of(RoleName.CAJERO));
    }

    private SessionTokenClaims claims() {
        return new SessionTokenClaims(user, sid, created, created.plus(Duration.ofMinutes(60)));
    }

    @Test
    void admittedPrincipalCarriesNoPasswordHashAndLiveRoles() {
        when(store.find(sid)).thenReturn(Optional.of(record(NOW.minusSeconds(10), null, true, 3)));
        Admission admission = service.admit(claims(), true);
        assertEquals(AdmissionDecision.ADMITTED, admission.decision());
        assertNull(admission.principal().getPassword());
        assertEquals(sid, admission.principal().getSessionId());
        assertEquals(3, admission.principal().getSecurityVersion());
        assertEquals(Set.of(RoleName.CAJERO), admission.principal().getRoles());
        assertTrue(admission.principal().isEnabled());
        verify(store, never()).touch(any());
    }

    @Test
    void admissionDelegatesTheTouchToTheDispatcherAndNeverWritesInline() {
        when(store.find(sid)).thenReturn(Optional.of(record(NOW.minusSeconds(120), null, true, 3)));
        com.erppos.backend.erp.security.application.port.SessionTouchDispatcher dispatcher =
                mock(com.erppos.backend.erp.security.application.port.SessionTouchDispatcher.class);
        SessionAdmissionService buffered = new SessionAdmissionService(store, policy, clock, new SecurityAuditLogger(), dispatcher);
        assertEquals(AdmissionDecision.ADMITTED, buffered.admit(claims(), true).decision());
        verify(dispatcher).touch(sid, NOW); // el instante de actividad es el de la admision, no el del vaciado
        verify(store, never()).touch(any());
        // A dispatcher that throws can never fail an admitted request.
        doThrow(new IllegalStateException("synthetic")).when(dispatcher).touch(sid, NOW);
        assertEquals(AdmissionDecision.ADMITTED, buffered.admit(claims(), true).decision());
    }

    @Test
    void touchOnlyWhenEligibleAndCountedAsActivity() {
        when(store.find(sid)).thenReturn(Optional.of(record(NOW.minusSeconds(120), null, true, 3)));
        service.admit(claims(), false);
        verify(store, never()).touch(any());
        service.admit(claims(), true);
        verify(store).touch(sid);
    }

    @Test
    void failedTouchNeverFailsAnAdmittedRequest() {
        when(store.find(sid)).thenReturn(Optional.of(record(NOW.minusSeconds(120), null, true, 3)));
        doThrow(new SessionStoreUnavailableException("synthetic", null)).when(store).touch(sid);
        assertEquals(AdmissionDecision.ADMITTED, service.admit(claims(), true).decision());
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
    void absoluteExpiryAndTokenSessionMismatchAreRejected() {
        SessionRecord expired = new SessionRecord(sid, user, 3, created.minus(Duration.ofMinutes(60)), NOW.minusSeconds(1), NOW, null, "u", "e", true, 3, Set.of());
        when(store.find(sid)).thenReturn(Optional.of(expired));
        SessionTokenClaims claims = new SessionTokenClaims(user, sid, created.minus(Duration.ofMinutes(60)), NOW);
        assertEquals(AdmissionDecision.EXPIRED_ABSOLUTE, service.admit(claims, true).decision());

        when(store.find(sid)).thenReturn(Optional.of(record(NOW.minusSeconds(10), null, true, 3)));
        assertEquals(AdmissionDecision.TOKEN_MISMATCH, service.admit(new SessionTokenClaims(UUID.randomUUID(), sid, created, created.plus(Duration.ofMinutes(60))), true).decision());
        assertEquals(AdmissionDecision.TOKEN_MISMATCH, service.admit(new SessionTokenClaims(user, sid, created, created.plus(Duration.ofMinutes(61))), true).decision());
        assertEquals(AdmissionDecision.TOKEN_MISMATCH, service.admit(new SessionTokenClaims(user, sid, created.plusSeconds(1), created.plus(Duration.ofMinutes(60))), true).decision());
    }

    @Test
    void storeOutagePropagatesToTheFilterClassifier() {
        when(store.find(sid)).thenThrow(new SessionStoreUnavailableException("synthetic", null));
        org.junit.jupiter.api.Assertions.assertThrows(SessionStoreUnavailableException.class, () -> service.admit(claims(), true));
    }

    private void assertRejected(Optional<SessionRecord> row, AdmissionDecision expected) {
        when(store.find(sid)).thenReturn(row);
        Admission admission = service.admit(claims(), true);
        assertEquals(expected, admission.decision());
        assertNull(admission.principal());
    }
}

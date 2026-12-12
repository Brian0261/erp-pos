package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import com.erppos.backend.erp.security.application.AuthRejectedException;
import com.erppos.backend.erp.security.application.AuthRejection;
import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.login.LoginThrottleService;
import com.erppos.backend.erp.security.application.port.LoginThrottleStore;
import com.erppos.backend.erp.security.application.port.LoginThrottleStore.Decision;
import com.erppos.backend.erp.security.application.port.LoginThrottleStore.Scope;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecurityProperties;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.persistence.UserJpaRepository;

/** R-2: derivacion de cubetas, identificadores ambiguos y comportamiento ante un rechazo. */
class LoginThrottleServiceTest {

    private final LoginThrottleStore store = mock(LoginThrottleStore.class);
    private final UserJpaRepository users = mock(UserJpaRepository.class);
    private final SecurityAuditLogger audit = mock(SecurityAuditLogger.class);

    private LoginThrottleService service(int keySeed) {
        AuthSecurityProperties p = TestAuthSettings.properties();
        p.setThrottleKey(TestAuthSettings.key(keySeed));
        return new LoginThrottleService(store, users, new AuthSecuritySettings(p), audit);
    }

    private int[] attempt(LoginThrottleService service, String identifier, String source) {
        ArgumentCaptor<Integer> buckets = ArgumentCaptor.forClass(Integer.class);
        when(store.attempt(anyInt(), anyInt(), anyInt())).thenReturn(Decision.allow());
        service.admit(identifier, source);
        verify(store, org.mockito.Mockito.atLeastOnce())
                .attempt(buckets.capture(), buckets.capture(), buckets.capture());
        List<Integer> all = buckets.getAllValues();
        int n = all.size();
        return new int[] {all.get(n - 3), all.get(n - 2), all.get(n - 1)};
    }

    @Test
    void usernameAndEmailOfTheSameAccountShareTheAccountLimit() {
        UUID id = UUID.randomUUID();
        when(users.findIdsByIdentifier("cajero1")).thenReturn(List.of(id));
        when(users.findIdsByIdentifier("cajero1@example.invalid")).thenReturn(List.of(id));
        LoginThrottleService service = service(1);
        assertThat(attempt(service, "cajero1", "4:203.0.113.9")).containsExactly(attempt(service, "cajero1@example.invalid", "4:203.0.113.9"));
    }

    @Test
    void identifiersAreNotCaseSensitiveBuckets() {
        when(users.findIdsByIdentifier(org.mockito.ArgumentMatchers.anyString())).thenReturn(List.of());
        LoginThrottleService service = service(1);
        assertThat(attempt(service, "Desconocido", "4:203.0.113.9")).containsExactly(attempt(service, "DESCONOCIDO", "4:203.0.113.9"));
    }

    @Test
    void anAmbiguousIdentifierNeverAttributesTheAttemptToOneAccount() {
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        when(users.findIdsByIdentifier("ambiguo")).thenReturn(List.of(a, b));
        when(users.findIdsByIdentifier("unico")).thenReturn(List.of(a));
        LoginThrottleService service = service(1);
        LoginThrottleService.Ticket ambiguous = serviceTicket(service, "ambiguo");
        assertThat(ambiguous.matchesPrincipal(a)).isFalse();
        assertThat(ambiguous.matchesPrincipal(b)).isFalse();
        assertThat(serviceTicket(service, "unico").matchesPrincipal(a)).isTrue();
        assertThat(serviceTicket(service, "unico").matchesPrincipal(b)).isFalse();
    }

    private LoginThrottleService.Ticket serviceTicket(LoginThrottleService service, String identifier) {
        when(store.attempt(anyInt(), anyInt(), anyInt())).thenReturn(Decision.allow());
        return service.admit(identifier, "4:203.0.113.9");
    }

    @Test
    void bucketsAreBoundedKeyedAndDoNotExposeIdentifiers() {
        when(users.findIdsByIdentifier(org.mockito.ArgumentMatchers.anyString())).thenReturn(List.of());
        int[] first = attempt(service(1), "cajero1", "4:203.0.113.9");
        assertThat(first[0]).isBetween(0, (1 << 16) - 1);
        assertThat(first[1]).isBetween(0, (1 << 18) - 1);
        assertThat(first[2]).isBetween(0, (1 << 16) - 1);
        // A different key yields different buckets for the same input (the key is not recoverable from the data).
        assertThat(attempt(service(2), "cajero1", "4:203.0.113.9")).isNotEqualTo(first);
        // The source scope depends only on the source; the account scope only on the account.
        int[] otherSource = attempt(service(1), "cajero1", "4:198.51.100.7");
        assertThat(otherSource[0]).isEqualTo(first[0]);
        assertThat(otherSource[2]).isNotEqualTo(first[2]);
        int[] otherAccount = attempt(service(1), "cajero2", "4:203.0.113.9");
        assertThat(otherAccount[2]).isEqualTo(first[2]);
        assertThat(otherAccount[0]).isNotEqualTo(first[0]);
    }

    @Test
    void aDenialRaisesTheThrottledRejectionWithRetryAfterAndAuditsTheScopeOnly() {
        when(users.findIdsByIdentifier(org.mockito.ArgumentMatchers.anyString())).thenReturn(List.of());
        when(store.attempt(anyInt(), anyInt(), anyInt())).thenReturn(Decision.deny(Duration.ofSeconds(321), Scope.SOURCE));
        LoginThrottleService service = service(1);
        assertThatThrownBy(() -> service.admit("cajero1", "4:203.0.113.9"))
                .isInstanceOfSatisfying(AuthRejectedException.class, ex -> {
                    assertThat(ex.getRejection()).isEqualTo(AuthRejection.LOGIN_THROTTLED);
                    assertThat(ex.getRetryAfter()).isEqualTo(Duration.ofSeconds(321));
                });
        verify(audit).throttled("SOURCE");
    }
}

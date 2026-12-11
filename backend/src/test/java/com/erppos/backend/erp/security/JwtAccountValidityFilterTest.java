package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

import com.erppos.backend.erp.security.adapter.security.AuthFailure;
import com.erppos.backend.erp.security.adapter.security.JwtAuthenticationFilter;
import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.SessionAdmissionService;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtProperties;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;

import jakarta.servlet.FilterChain;

/**
 * Identidades historicas preservadas (nombre y finalidad): {@code expiredCredentialContinuesWithoutAuthenticationOrLookup}
 * y {@code malformedCredentialContinuesWithoutAuthenticationOrLookup} no cambian.
 *
 * <p>SUSTITUCION DELIBERADA DE UNA IDENTIDAD (SEC-SESSION-1C, H-1):
 * <ul>
 *   <li>Identidad historica: {@code lookupOutagePropagatesAndLeavesTheRequestUnauthenticated}.</li>
 *   <li>Identidad actual: {@code lookupOutageFailsClosedMarksUnavailableAndLeavesTheRequestUnauthenticated}.</li>
 *   <li>Contrato anterior: la excepcion de persistencia se propagaba fuera del filtro; el contenedor la convertia en
 *       un despacho /error que terminaba en un 401 enganoso (H-1, reproducido sobre d337d03).</li>
 *   <li>Contrato actual: ninguna excepcion escapa del filtro; el contexto queda sin autenticar, se marca
 *       {@link AuthFailure#UNAVAILABLE} y la cadena continua para que el punto de entrada responda 503. Que el
 *       controlador protegido no se ejecuta y que el cuerpo es 503 se acredita con HTTP real en
 *       {@code AuthHttpContractIntegrationTest} (H-1).</li>
 *   <li>Motivo: el nombre anterior describia una propagacion que el nuevo contrato prohibe expresamente.</li>
 *   <li>Garantia: se conserva la ausencia de autenticacion ante la caida y se fortalece (503 explicito, nunca 401
 *       ni acceso concedido); las aserciones de autenticacion nula no se debilitan.</li>
 * </ul>
 */
class JwtAccountValidityFilterTest {
    private static final String TEST_KEY = "synthetic-unit-key-" + UUID.randomUUID() + UUID.randomUUID();
    private final Clock clock = Clock.fixed(Instant.parse("2030-01-01T00:00:00Z"), ZoneOffset.UTC);
    private final AuthSessionStore store = mock(AuthSessionStore.class);
    private final FilterChain chain = mock(FilterChain.class);
    private final MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/auth/me");
    private final MockHttpServletResponse response = new MockHttpServletResponse();

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void expiredCredentialContinuesWithoutAuthenticationOrLookup() throws Exception {
        JwtTokenService tokens = tokens();
        Instant issued = clock.instant().minus(Duration.ofMinutes(61));
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + tokens.issue(UUID.randomUUID(), UUID.randomUUID(), issued, issued.plus(Duration.ofMinutes(60))));
        filter(tokens).doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.INVALID_TOKEN, AuthFailure.of(request));
        verifyNoInteractions(store);
        verify(chain).doFilter(request, response);
    }

    @Test
    void malformedCredentialContinuesWithoutAuthenticationOrLookup() throws Exception {
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer invalid-test-credential");
        filter(tokens()).doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.INVALID_TOKEN, AuthFailure.of(request));
        verifyNoInteractions(store);
        verify(chain).doFilter(request, response);
    }

    @Test
    void lookupOutageFailsClosedMarksUnavailableAndLeavesTheRequestUnauthenticated() throws Exception {
        JwtTokenService tokens = tokens();
        Instant issued = clock.instant();
        UUID sessionId = UUID.randomUUID();
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + tokens.issue(UUID.randomUUID(), sessionId, issued, issued.plus(Duration.ofMinutes(60))));
        when(store.find(sessionId)).thenThrow(new SessionStoreUnavailableException("Synthetic lookup outage", new RuntimeException()));

        filter(tokens).doFilter(request, response, chain); // ya no propaga: fail-closed y 503 en el entry point

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.UNAVAILABLE, AuthFailure.of(request));
        verify(chain).doFilter(request, response);
    }

    @Test
    void unexpectedDefectIsMarkedAsInternalErrorNotAsInvalidCredential() throws Exception {
        JwtTokenService tokens = tokens();
        Instant issued = clock.instant();
        UUID sessionId = UUID.randomUUID();
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + tokens.issue(UUID.randomUUID(), sessionId, issued, issued.plus(Duration.ofMinutes(60))));
        when(store.find(sessionId)).thenThrow(new IllegalStateException("synthetic defect"));

        filter(tokens).doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.ERROR, AuthFailure.of(request));
        verify(chain).doFilter(request, response);
    }

    @Test
    void controllerFailuresAreNeverClassifiedAsAuthenticationFailures() throws Exception {
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer invalid-test-credential");
        IllegalStateException controllerDefect = new IllegalStateException("synthetic controller defect");
        org.mockito.Mockito.doThrow(controllerDefect).when(chain).doFilter(request, response);

        org.junit.jupiter.api.Assertions.assertSame(controllerDefect, org.junit.jupiter.api.Assertions.assertThrows(
                IllegalStateException.class, () -> filter(tokens()).doFilter(request, response, chain)));
    }

    private JwtTokenService tokens() {
        JwtProperties properties = new JwtProperties();
        properties.setSecret(TEST_KEY);
        properties.setExpirationMs(Duration.ofMinutes(60).toMillis());
        return new JwtTokenService(properties, clock);
    }

    private JwtAuthenticationFilter filter(JwtTokenService tokens) {
        SessionSecurityPolicy policy = new SessionSecurityPolicy(Duration.ofMinutes(60), Duration.ofMinutes(15),
                Duration.ofSeconds(60), 60, Duration.ofHours(1));
        SecurityAuditLogger audit = new SecurityAuditLogger();
        return new JwtAuthenticationFilter(tokens, new SessionAdmissionService(store, policy, clock, audit), audit);
    }
}

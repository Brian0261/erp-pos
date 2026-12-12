package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

import com.erppos.backend.erp.security.adapter.security.AuthErrorWriter;
import com.erppos.backend.erp.security.adapter.security.AuthFailure;
import com.erppos.backend.erp.security.adapter.security.AuthHttp;
import com.erppos.backend.erp.security.adapter.security.SessionCookieAuthenticationFilter;
import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.SessionAdmissionService;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.session.SessionRecord;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec.Issued;
import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.FilterChain;
import jakarta.servlet.http.Cookie;

/**
 * Identidades historicas preservadas (nombre y finalidad): {@code expiredCredentialContinuesWithoutAuthenticationOrLookup},
 * {@code malformedCredentialContinuesWithoutAuthenticationOrLookup}, {@code lookupOutageFailsClosedMarksUnavailableAndLeavesTheRequestUnauthenticated},
 * {@code unexpectedDefectIsMarkedAsInternalErrorNotAsInvalidCredential} y {@code controllerFailuresAreNeverClassifiedAsAuthenticationFailures}.
 *
 * <p>SUSTITUCION DELIBERADA (SEC-SESSION-1D): la clase {@code JwtAccountValidityFilterTest} verificaba el filtro JWT, que ya no
 * existe (la credencial es una cookie opaca verificada contra PostgreSQL). Cada identidad se conserva sobre el filtro de cookie
 * con la misma finalidad: una credencial vencida o malformada continua sin autenticacion; una caida del almacen es fail-closed
 * (UNAVAILABLE); un defecto inesperado es ERROR y nunca una credencial invalida; el fallo del controlador nunca se reclasifica.
 * Se agregan pruebas de rechazo previo a la base de datos (Authorization legacy, cookie ambigua) y de vinculacion.
 */
class SessionCookieAuthenticationFilterTest {

    private static final Instant NOW = Instant.parse("2030-01-01T10:00:00Z");
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final AuthSessionStore store = mock(AuthSessionStore.class);
    private final FilterChain chain = mock(FilterChain.class);
    private final SessionCredentialCodec codec = new SessionCredentialCodec();
    private final MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/auth/me");
    private final MockHttpServletResponse response = new MockHttpServletResponse();
    private final Issued issued = codec.issue();
    private final UUID user = UUID.randomUUID();

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    private SessionRecord record(Instant expiresAt, Instant lastSeen) {
        return new SessionRecord(issued.sessionId(), user, 1, NOW.minus(Duration.ofMinutes(5)), lastSeen, expiresAt, null,
                "synthetic-user", "synthetic@invalid.test", true, 1, Set.of(RoleName.CAJERO), issued.credentialHash(), issued.bindingId(), null);
    }

    private SessionCookieAuthenticationFilter filter() {
        SessionSecurityPolicy policy = new SessionSecurityPolicy(Duration.ofMinutes(60), Duration.ofMinutes(15), Duration.ofSeconds(60), 60, Duration.ofHours(1));
        SecurityAuditLogger audit = new SecurityAuditLogger();
        AuthErrorWriter writer = new AuthErrorWriter(new ObjectMapper().findAndRegisterModules(), new ErrorResponseFactory());
        return new SessionCookieAuthenticationFilter(codec, new SessionAdmissionService(store, policy, clock, audit),
                TestAuthSettings.settings(), writer, audit);
    }

    private void withCookie(String value) {
        request.setCookies(new Cookie(TestAuthSettings.COOKIE, value));
    }

    @Test
    void expiredCredentialContinuesWithoutAuthenticationOrLookup() throws Exception {
        // Credencial vencida segun el almacen: sin autenticacion, marcada como terminada, sin ejecutar nada.
        withCookie(issued.cookieValue());
        when(store.find(issued.sessionId())).thenReturn(Optional.of(record(NOW.minusSeconds(1), NOW.minusSeconds(30))));
        request.addHeader(AuthHttp.BINDING_HEADER, issued.bindingId().toString());
        filter().doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.ENDED, AuthFailure.of(request));
        verify(store, never()).touch(org.mockito.ArgumentMatchers.any());
        verify(chain).doFilter(request, response);
    }

    @Test
    void malformedCredentialContinuesWithoutAuthenticationOrLookup() throws Exception {
        withCookie("invalid-test-credential");
        filter().doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.INVALID_CREDENTIAL, AuthFailure.of(request));
        verifyNoInteractions(store);
        verify(chain).doFilter(request, response);
    }

    @Test
    void legacyAuthorizationHeaderIsRejectedWithoutLookup() throws Exception {
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer eyJhbGciOiJIUzI1NiJ9.synthetic.synthetic");
        filter().doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.LEGACY_CREDENTIAL, AuthFailure.of(request));
        verifyNoInteractions(store);
    }

    @Test
    void anAuthorizationHeaderNeverCoexistsWithAValidCookie() throws Exception {
        withCookie(issued.cookieValue());
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer synthetic");
        filter().doFilter(request, response, chain);
        assertNull(SecurityContextHolder.getContext().getAuthentication(), "the cookie is not honoured when Authorization is present");
        assertEquals(AuthFailure.LEGACY_CREDENTIAL, AuthFailure.of(request));
        verifyNoInteractions(store);
    }

    @Test
    void duplicatedCookieIsAmbiguousAndNeverLooksUp() throws Exception {
        request.setCookies(new Cookie(TestAuthSettings.COOKIE, issued.cookieValue()), new Cookie(TestAuthSettings.COOKIE, codec.issue().cookieValue()));
        filter().doFilter(request, response, chain);
        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.AMBIGUOUS, AuthFailure.of(request));
        verifyNoInteractions(store);
    }

    @Test
    void aCookieWithAnotherNameIsIgnored() throws Exception {
        request.setCookies(new Cookie("__Host-inktoy-other-session", issued.cookieValue()));
        filter().doFilter(request, response, chain);
        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertNull(AuthFailure.of(request));
        verifyNoInteractions(store);
    }

    @Test
    void lookupOutageFailsClosedMarksUnavailableAndLeavesTheRequestUnauthenticated() throws Exception {
        withCookie(issued.cookieValue());
        when(store.find(issued.sessionId())).thenThrow(new SessionStoreUnavailableException("Synthetic lookup outage", new RuntimeException()));

        filter().doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.UNAVAILABLE, AuthFailure.of(request));
        verify(chain).doFilter(request, response);
    }

    @Test
    void unexpectedDefectIsMarkedAsInternalErrorNotAsInvalidCredential() throws Exception {
        withCookie(issued.cookieValue());
        when(store.find(issued.sessionId())).thenThrow(new IllegalStateException("synthetic defect"));

        filter().doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(AuthFailure.ERROR, AuthFailure.of(request));
        verify(chain).doFilter(request, response);
    }

    @Test
    void controllerFailuresAreNeverClassifiedAsAuthenticationFailures() throws Exception {
        withCookie("invalid-test-credential");
        IllegalStateException controllerDefect = new IllegalStateException("synthetic controller defect");
        doThrow(controllerDefect).when(chain).doFilter(request, response);

        assertSame(controllerDefect, assertThrows(IllegalStateException.class, () -> filter().doFilter(request, response, chain)));
    }

    @Test
    void admittedRequestWithoutBindingIs428AndNeverReachesTheChain() throws Exception {
        request.setRequestURI("/api/v1/products");
        withCookie(issued.cookieValue());
        when(store.find(issued.sessionId())).thenReturn(Optional.of(record(NOW.plusSeconds(3000), NOW.minusSeconds(30))));
        filter().doFilter(request, response, chain);
        assertEquals(428, response.getStatus());
        assertEquals("BINDING_REQUIRED", response.getHeader(AuthHttp.CODE_HEADER));
        assertEquals(AuthHttp.NOT_APPLIED, response.getHeader(AuthHttp.OUTCOME_HEADER));
        assertNull(response.getHeader(HttpHeaders.SET_COOKIE));
        verify(chain, never()).doFilter(request, response);
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test
    void admittedRequestWithAnotherBindingIs409() throws Exception {
        request.setRequestURI("/api/v1/products");
        withCookie(issued.cookieValue());
        request.addHeader(AuthHttp.BINDING_HEADER, UUID.randomUUID().toString());
        when(store.find(issued.sessionId())).thenReturn(Optional.of(record(NOW.plusSeconds(3000), NOW.minusSeconds(30))));
        filter().doFilter(request, response, chain);
        assertEquals(409, response.getStatus());
        assertEquals("AUTH_SESSION_MISMATCH", response.getHeader(AuthHttp.CODE_HEADER));
        assertNull(response.getHeader(HttpHeaders.SET_COOKIE));
        verify(chain, never()).doFilter(request, response);
    }

    @Test
    void admittedRequestExposesOnlyTheDerivedCsrfTokenAndNeverTheSecret() throws Exception {
        request.setRequestURI("/api/v1/products");
        withCookie(issued.cookieValue());
        request.addHeader(AuthHttp.BINDING_HEADER, issued.bindingId().toString());
        when(store.find(issued.sessionId())).thenReturn(Optional.of(record(NOW.plusSeconds(3000), NOW.minusSeconds(120))));
        filter().doFilter(request, response, chain);
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());
        assertEquals(issued.csrfToken(), request.getAttribute(SessionCookieAuthenticationFilter.CSRF_ATTRIBUTE));
        assertNotNull(request.getAttribute(SessionCookieAuthenticationFilter.ACTIVITY_ATTRIBUTE), "activity candidate (not yet recorded)");
        verify(store, never()).touch(org.mockito.ArgumentMatchers.any());
        for (java.util.Enumeration<String> names = request.getAttributeNames(); names.hasMoreElements();) {
            Object value = request.getAttribute(names.nextElement());
            assertEquals(false, String.valueOf(value).contains(issued.cookieValue().substring(26)), "the secret never leaves the filter");
        }
    }

    @Test
    void bootstrapDoesNotRequireBindingAndDoesNotCountAsActivity() throws Exception {
        request.setRequestURI(AuthHttp.SESSION_PATH);
        withCookie(issued.cookieValue());
        when(store.find(issued.sessionId())).thenReturn(Optional.of(record(NOW.plusSeconds(3000), NOW.minusSeconds(120))));
        filter().doFilter(request, response, chain);
        assertNotNull(SecurityContextHolder.getContext().getAuthentication());
        assertNull(request.getAttribute(SessionCookieAuthenticationFilter.ACTIVITY_ATTRIBUTE));
        assertNotNull(request.getAttribute(SessionCookieAuthenticationFilter.SESSION_ATTRIBUTE));
        verify(chain).doFilter(request, response);
    }
}

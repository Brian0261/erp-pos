package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import com.erppos.backend.erp.security.adapter.security.AuthErrorWriter;
import com.erppos.backend.erp.security.adapter.security.RequestOriginGuardFilter;
import com.erppos.backend.erp.security.application.SecurityAuditLogger;

import jakarta.servlet.http.HttpServletRequest;

/** CSRF/CORS defensa en profundidad: Origin exacto, Fetch Metadata y Content-Type estricto, antes de cualquier otro control. */
class RequestOriginGuardFilterTest {

    private final AuthErrorWriter writer = mock(AuthErrorWriter.class);
    private final SecurityAuditLogger audit = mock(SecurityAuditLogger.class);
    private final RequestOriginGuardFilter filter = new RequestOriginGuardFilter(TestAuthSettings.settings(), writer, audit);

    private static MockHttpServletRequest post(String path) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
        request.setRequestURI(path);
        request.addHeader("Origin", TestAuthSettings.ORIGIN);
        request.addHeader("Content-Type", "application/json");
        return request;
    }

    private boolean passes(MockHttpServletRequest request) throws Exception {
        MockFilterChain chain = new MockFilterChain();
        filter.doFilter(request, new MockHttpServletResponse(), chain);
        return chain.getRequest() != null;
    }

    @Test
    void anExactOriginPasses() throws Exception {
        assertThat(passes(post("/api/v1/sales"))).isTrue();
        verify(writer, never()).write(any(HttpServletRequest.class), any(), any(), anyString(), anyString(), any());
    }

    static Stream<Arguments> violations() {
        return Stream.of(
                Arguments.of("missing Origin on a mutation", (java.util.function.Consumer<MockHttpServletRequest>) r -> r.removeHeader("Origin"), "ORIGIN_REJECTED"),
                Arguments.of("null Origin", (java.util.function.Consumer<MockHttpServletRequest>) r -> { r.removeHeader("Origin"); r.addHeader("Origin", "null"); }, "ORIGIN_REJECTED"),
                Arguments.of("another origin", (java.util.function.Consumer<MockHttpServletRequest>) r -> { r.removeHeader("Origin"); r.addHeader("Origin", "http://evil.localhost:4200"); }, "ORIGIN_REJECTED"),
                Arguments.of("same host, other port", (java.util.function.Consumer<MockHttpServletRequest>) r -> { r.removeHeader("Origin"); r.addHeader("Origin", "http://erp-test.localhost:4201"); }, "ORIGIN_REJECTED"),
                Arguments.of("duplicated Origin", (java.util.function.Consumer<MockHttpServletRequest>) r -> r.addHeader("Origin", TestAuthSettings.ORIGIN), "ORIGIN_REJECTED"),
                Arguments.of("Sec-Fetch-Site same-site", (java.util.function.Consumer<MockHttpServletRequest>) r -> r.addHeader("Sec-Fetch-Site", "same-site"), "ORIGIN_REJECTED"),
                Arguments.of("Sec-Fetch-Site cross-site", (java.util.function.Consumer<MockHttpServletRequest>) r -> r.addHeader("Sec-Fetch-Site", "cross-site"), "ORIGIN_REJECTED"),
                Arguments.of("Sec-Fetch-Site none", (java.util.function.Consumer<MockHttpServletRequest>) r -> r.addHeader("Sec-Fetch-Site", "none"), "ORIGIN_REJECTED"),
                Arguments.of("duplicated Sec-Fetch-Site", (java.util.function.Consumer<MockHttpServletRequest>) r -> { r.addHeader("Sec-Fetch-Site", "same-origin"); r.addHeader("Sec-Fetch-Site", "same-origin"); }, "ORIGIN_REJECTED"),
                Arguments.of("Sec-Fetch-Mode navigate", (java.util.function.Consumer<MockHttpServletRequest>) r -> r.addHeader("Sec-Fetch-Mode", "navigate"), "ORIGIN_REJECTED"));
    }

    @ParameterizedTest(name = "{0} is rejected with 403 and never reaches the chain")
    @MethodSource("violations")
    void rejectsBeforeAnythingElse(String label, java.util.function.Consumer<MockHttpServletRequest> mutate, String code) throws Exception {
        MockHttpServletRequest request = post("/api/v1/sales");
        mutate.accept(request);
        assertThat(passes(request)).isFalse();
        verify(writer).write(any(HttpServletRequest.class), any(), eq(HttpStatus.FORBIDDEN), eq(code), anyString(), eq("not-applied"));
        verify(audit).guardRejected(anyString());
    }

    @Test
    void aSafeRequestWithoutOriginPassesButAForeignOriginDoesNot() throws Exception {
        MockHttpServletRequest get = new MockHttpServletRequest("GET", "/api/v1/auth/me");
        get.setRequestURI("/api/v1/auth/me");
        assertThat(passes(get)).isTrue();
        MockHttpServletRequest foreign = new MockHttpServletRequest("GET", "/api/v1/auth/me");
        foreign.setRequestURI("/api/v1/auth/me");
        foreign.addHeader("Origin", "http://evil.localhost:4200");
        assertThat(passes(foreign)).isFalse();
    }

    @Test
    void publicStorefrontAndHealthReadsAreExemptBecauseTheyCarryNoBrowserMetadata() throws Exception {
        MockHttpServletRequest storefront = new MockHttpServletRequest("GET", "/api/v1/storefront/products");
        storefront.setRequestURI("/api/v1/storefront/products");
        storefront.addHeader("Origin", "https://anything.example.invalid");
        assertThat(passes(storefront)).isTrue();
        MockHttpServletRequest health = new MockHttpServletRequest("GET", "/api/v1/health");
        health.setRequestURI("/api/v1/health");
        assertThat(passes(health)).isTrue();
    }

    @ParameterizedTest(name = "login/discard Content-Type [{0}] -> {1}")
    @MethodSource("contentTypes")
    void loginAndDiscardRequireStrictUtf8Json(String contentType, boolean accepted) throws Exception {
        for (String path : new String[] {"/api/v1/auth/login", "/api/v1/auth/credential/discard"}) {
            MockHttpServletRequest request = post(path);
            request.removeHeader("Content-Type");
            if (contentType != null) {
                request.addHeader("Content-Type", contentType);
            }
            assertThat(passes(request)).isEqualTo(accepted);
        }
    }

    static Stream<Arguments> contentTypes() {
        return Stream.of(
                Arguments.of("application/json", true),
                Arguments.of("application/json; charset=UTF-8", true),
                Arguments.of("application/json;charset=utf-8", true),
                Arguments.of("text/plain", false),
                Arguments.of("application/x-www-form-urlencoded", false),
                Arguments.of("multipart/form-data; boundary=x", false),
                Arguments.of("application/json; charset=ISO-8859-1", false),
                Arguments.of("application/json; foo=bar", false),
                Arguments.of("application/xml", false),
                Arguments.of(null, false));
    }
}

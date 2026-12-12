package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.web.csrf.CsrfToken;

import com.erppos.backend.erp.security.adapter.security.HeaderOnlyCsrfTokenRequestHandler;
import com.erppos.backend.erp.security.adapter.security.SessionCookieAuthenticationFilter;
import com.erppos.backend.erp.security.adapter.security.SessionDerivedCsrfTokenRepository;

/** CSRF sin estado: el token esperado se deriva de la sesion admitida y solo se acepta por una cabecera canonica unica. */
class CsrfComponentsTest {

    private static final String TOKEN = "A".repeat(43);
    private final HeaderOnlyCsrfTokenRequestHandler handler = new HeaderOnlyCsrfTokenRequestHandler();
    private final SessionDerivedCsrfTokenRepository repository = new SessionDerivedCsrfTokenRepository();

    private CsrfToken expected(MockHttpServletRequest request) {
        request.setAttribute(SessionCookieAuthenticationFilter.CSRF_ATTRIBUTE, TOKEN);
        return repository.loadToken(request);
    }

    @Test
    void theRepositoryDerivesTheTokenFromTheAdmittedSessionAndNeverWritesAnything() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/sales");
        assertThat(repository.loadToken(request)).isNull(); // no admitted session: nothing to compare against
        assertThat(expected(request).getToken()).isEqualTo(TOKEN);
        MockHttpServletResponse response = new MockHttpServletResponse();
        repository.saveToken(repository.generateToken(request), request, response);
        assertThat(response.getHeaderNames()).isEmpty(); // invariant I-1: no Set-Cookie
        assertThat(request.getSession(false)).isNull(); // never an HttpSession
        assertThat(repository.generateToken(request).getToken()).isNotEqualTo(repository.generateToken(request).getToken());
    }

    @Test
    void theHandlerResolvesOnlyAnExactSingleCanonicalHeader() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/sales");
        CsrfToken token = expected(request);
        assertThat(handler.resolveCsrfTokenValue(request, token)).isNull(); // absent
        request.addHeader("X-XSRF-TOKEN", TOKEN);
        assertThat(handler.resolveCsrfTokenValue(request, token)).isEqualTo(TOKEN);
        request.addHeader("X-XSRF-TOKEN", TOKEN); // duplicated header
        assertThat(handler.resolveCsrfTokenValue(request, token)).isNull();
    }

    @Test
    void aFormParameterIsNeverAnAcceptedChannelAndMalformedValuesAreAbsent() {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/v1/sales");
        CsrfToken token = expected(request);
        request.setParameter("_csrf", TOKEN);
        assertThat(handler.resolveCsrfTokenValue(request, token)).isNull();
        for (String malformed : new String[] {"", " ", "short", "A".repeat(42), "A".repeat(44), "A".repeat(42) + "+", "A".repeat(42) + "=", "A".repeat(42) + " "}) {
            MockHttpServletRequest other = new MockHttpServletRequest("POST", "/api/v1/sales");
            other.addHeader("X-XSRF-TOKEN", malformed);
            assertThat(handler.resolveCsrfTokenValue(other, token)).as("value [%s]", malformed).isNull();
        }
    }
}

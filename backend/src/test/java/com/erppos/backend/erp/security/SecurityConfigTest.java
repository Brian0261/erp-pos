package com.erppos.backend.erp.security;

import com.erppos.backend.erp.security.adapter.security.SecurityConfig;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class SecurityConfigTest {

    private static final String ORIGIN = "http://erp-test.localhost:4200";

    @Test
    void shouldAllowExactlyTheErpOriginAndNothingElse() {
        CorsConfiguration corsConfiguration = resolveCorsConfiguration();

        assertEquals(List.of(ORIGIN), corsConfiguration.getAllowedOrigins());
    }

    @Test
    void shouldConfigureCorsPoliciesForTheCookieSessionApi() {
        CorsConfiguration corsConfiguration = resolveCorsConfiguration();

        assertEquals(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"), corsConfiguration.getAllowedMethods());
        assertEquals(
                List.of("Content-Type", "Accept", "Origin", "X-Trace-Id", "If-Match", "X-Inktoy-Session", "X-XSRF-TOKEN"),
                corsConfiguration.getAllowedHeaders()
        );
        assertFalse(corsConfiguration.getAllowedHeaders().contains("Authorization"), "the bearer no longer exists");
        assertEquals(List.of("ETag"), corsConfiguration.getExposedHeaders());
        // Las credenciales (cookies) viajan same-origin por el proxy; CORS nunca las habilita entre origenes.
        assertFalse(Boolean.TRUE.equals(corsConfiguration.getAllowCredentials()));
    }

    private CorsConfiguration resolveCorsConfiguration() {
        SecurityConfig securityConfig = new SecurityConfig(null, null, null, null, null, TestAuthSettings.settings());
        CorsConfigurationSource source = securityConfig.corsConfigurationSource();
        MockHttpServletRequest request = new MockHttpServletRequest("OPTIONS", "/api/v1/auth/login");
        request.setRequestURI("/api/v1/auth/login");
        return source.getCorsConfiguration(request);
    }
}

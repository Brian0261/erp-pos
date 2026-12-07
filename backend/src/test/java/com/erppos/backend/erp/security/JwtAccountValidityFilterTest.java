package com.erppos.backend.erp.security;

import com.erppos.backend.erp.security.adapter.security.JwtAuthenticationFilter;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtProperties;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UserDetailsService;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class JwtAccountValidityFilterTest {
    private static final String SUBJECT = "synthetic-actor";
    private final String testKey = UUID.randomUUID().toString();
    private final UserDetailsService users = mock(UserDetailsService.class);
    private final FilterChain chain = mock(FilterChain.class);
    private final MockHttpServletRequest request = new MockHttpServletRequest();
    private final MockHttpServletResponse response = new MockHttpServletResponse();

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void expiredCredentialContinuesWithoutAuthenticationOrLookup() throws Exception {
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + signedCredential(Instant.EPOCH));
        filter().doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        verifyNoInteractions(users);
        verify(chain).doFilter(request, response);
    }

    @Test
    void malformedCredentialContinuesWithoutAuthenticationOrLookup() throws Exception {
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer invalid-test-credential");
        filter().doFilter(request, response, chain);

        assertNull(SecurityContextHolder.getContext().getAuthentication());
        verifyNoInteractions(users);
        verify(chain).doFilter(request, response);
    }

    @Test
    void lookupOutagePropagatesAndLeavesTheRequestUnauthenticated() {
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer " + signedCredential(Instant.parse("9999-01-01T00:00:00Z")));
        var outage = new DataAccessResourceFailureException("Synthetic lookup outage");
        when(users.loadUserByUsername(SUBJECT)).thenThrow(outage);

        assertSame(outage, assertThrows(DataAccessResourceFailureException.class,
                () -> filter().doFilter(request, response, chain)));
        assertNull(SecurityContextHolder.getContext().getAuthentication());
        verifyNoInteractions(chain);
    }

    private JwtAuthenticationFilter filter() {
        JwtProperties properties = new JwtProperties();
        properties.setSecret(testKey);
        return new JwtAuthenticationFilter(new JwtTokenService(properties), users);
    }

    private String signedCredential(Instant expiration) {
        return Jwts.builder()
                .subject(SUBJECT)
                .expiration(Date.from(expiration))
                .signWith(Keys.hmacShaKeyFor(testKey.getBytes(StandardCharsets.UTF_8)))
                .compact();
    }
}

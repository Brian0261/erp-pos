package com.erppos.backend.erp.security.adapter.security;

import java.security.SecureRandom;
import java.util.Base64;

import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.security.web.csrf.DefaultCsrfToken;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Repositorio de tokens CSRF sin estado y sin cookie: el token esperado es el derivado (HMAC con separacion de dominio)
 * del secreto de la sesion admitida, que {@link SessionCookieAuthenticationFilter} deja como atributo de la peticion.
 * Nunca crea HttpSession, nunca escribe cookies ({@link #saveToken} no hace nada: invariante I-1) y nunca aloja el
 * secreto. Sin sesion admitida {@link #loadToken} devuelve null y {@link #generateToken} produce un valor aleatorio
 * que no coincide con nada, de modo que Spring {@code CsrfFilter} lo trata como token ausente.
 */
public class SessionDerivedCsrfTokenRepository implements CsrfTokenRepository {

    private static final SecureRandom RANDOM = new SecureRandom();

    @Override
    public CsrfToken generateToken(HttpServletRequest request) {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return new DefaultCsrfToken(AuthHttp.CSRF_HEADER, "_csrf", Base64.getUrlEncoder().withoutPadding().encodeToString(bytes));
    }

    @Override
    public void saveToken(CsrfToken token, HttpServletRequest request, HttpServletResponse response) {
        // Sin estado: el token se deriva de la sesion; nada se persiste ni se envia por cookie.
    }

    @Override
    public CsrfToken loadToken(HttpServletRequest request) {
        Object expected = request.getAttribute(SessionCookieAuthenticationFilter.CSRF_ATTRIBUTE);
        return expected instanceof String token ? new DefaultCsrfToken(AuthHttp.CSRF_HEADER, "_csrf", token) : null;
    }
}

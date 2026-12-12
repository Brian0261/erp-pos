package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.stereotype.Component;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Responde segun la causa marcada por el filtro: 401 (sin credencial o credencial no admisible), 503 (almacen de
 * sesiones no disponible) o 500 (defecto). Cuerpos genericos con un codigo estable; solo el bootstrap
 * ({@code GET /api/v1/auth/session}) distingue ausente/invalida/terminada/sustituida, y nunca revela datos de otra
 * sesion. Sin {@code Set-Cookie} (invariante I-1) y con {@code Cache-Control: no-store}. La peticion no llego al
 * controlador: {@code X-Inktoy-Auth-Outcome: not-applied}.
 */
@Component
public class RestAuthenticationEntryPoint implements AuthenticationEntryPoint {

    private final AuthErrorWriter writer;

    public RestAuthenticationEntryPoint(AuthErrorWriter writer) {
        this.writer = writer;
    }

    @Override
    public void commence(HttpServletRequest request, HttpServletResponse response, AuthenticationException authException)
            throws IOException, ServletException {
        AuthFailure failure = AuthFailure.of(request);
        boolean bootstrap = AuthHttp.SESSION_PATH.equals(AuthHttp.pathOf(request));
        HttpStatus status = HttpStatus.UNAUTHORIZED;
        String code = "UNAUTHORIZED";
        String message = "Unauthorized";
        if (failure == AuthFailure.UNAVAILABLE) {
            status = HttpStatus.SERVICE_UNAVAILABLE;
            code = "AUTH_UNAVAILABLE";
            message = "Session verification unavailable";
        } else if (failure == AuthFailure.ERROR) {
            status = HttpStatus.INTERNAL_SERVER_ERROR;
            code = "INTERNAL_ERROR";
            message = "Unexpected error";
        } else if (failure == AuthFailure.LEGACY_CREDENTIAL) {
            code = "LEGACY_CREDENTIAL_REJECTED";
        } else if (failure == AuthFailure.AMBIGUOUS) {
            code = "AMBIGUOUS_CREDENTIAL";
        } else if (bootstrap) {
            code = failure == null ? "NO_CREDENTIAL"
                    : failure == AuthFailure.SUPERSEDED ? "CREDENTIAL_SUPERSEDED"
                    : failure == AuthFailure.ENDED ? "CREDENTIAL_ENDED" : "CREDENTIAL_INVALID";
        }
        writer.write(request, response, status, code, message, AuthHttp.NOT_APPLIED);
    }
}

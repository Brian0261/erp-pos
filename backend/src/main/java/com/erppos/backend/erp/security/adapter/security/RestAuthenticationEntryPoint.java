package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.stereotype.Component;

import com.erppos.backend.erp.shared.adapter.rest.ApiError;
import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Responde segun la causa marcada por el filtro: 401 (sin credenciales o credencial no admisible, con
 * WWW-Authenticate de RFC 6750), 503 (almacen de sesiones no disponible) o 500 (defecto). Cuerpos genericos
 * (no revelan la causa) y {@code Cache-Control: no-store}.
 */
@Component
public class RestAuthenticationEntryPoint implements AuthenticationEntryPoint {

    private final ObjectMapper objectMapper;
    private final ErrorResponseFactory errorResponseFactory;

    public RestAuthenticationEntryPoint(ObjectMapper objectMapper, ErrorResponseFactory errorResponseFactory) {
        this.objectMapper = objectMapper;
        this.errorResponseFactory = errorResponseFactory;
    }

    @Override
    public void commence(HttpServletRequest request, HttpServletResponse response, AuthenticationException authException)
            throws IOException, ServletException {
        AuthFailure failure = AuthFailure.of(request);
        HttpStatus status;
        String message;
        if (failure == AuthFailure.UNAVAILABLE) {
            status = HttpStatus.SERVICE_UNAVAILABLE;
            message = "Session verification unavailable";
        } else if (failure == AuthFailure.ERROR) {
            status = HttpStatus.INTERNAL_SERVER_ERROR;
            message = "Unexpected error";
        } else {
            status = HttpStatus.UNAUTHORIZED;
            message = "Unauthorized";
            response.setHeader(HttpHeaders.WWW_AUTHENTICATE,
                    failure == AuthFailure.INVALID_TOKEN ? "Bearer error=\"invalid_token\"" : "Bearer");
        }
        ApiError apiError = errorResponseFactory.build(request, status, message);
        response.setStatus(status.value());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        objectMapper.writeValue(response.getOutputStream(), apiError);
    }
}

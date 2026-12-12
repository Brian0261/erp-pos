package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;
import java.time.Instant;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Escribe respuestas JSON de autenticacion con codigo maquina-legible, {@code Cache-Control: no-store} y, cuando el
 * servidor puede acreditarlo, el resultado ({@code not-applied}/{@code unknown}). Nunca emite {@code Set-Cookie}
 * (invariante I-1: solo login 200, logout 204 y descarte 204 lo hacen).
 */
@Component
public class AuthErrorWriter {

    /** Cuerpo generico compatible con ApiError (+ {@code code}, aditivo): el codigo identifica el contrato; el mensaje nunca revela la causa interna. */
    public record Body(Instant timestamp, int status, String error, String code, String message, String path, String traceId) {
    }

    private final ObjectMapper objectMapper;
    private final ErrorResponseFactory errorResponseFactory;

    public AuthErrorWriter(ObjectMapper objectMapper, ErrorResponseFactory errorResponseFactory) {
        this.objectMapper = objectMapper;
        this.errorResponseFactory = errorResponseFactory;
    }

    public Body body(HttpServletRequest request, HttpStatus status, String code, String message) {
        String traceId = errorResponseFactory.build(request, status, message).traceId();
        return new Body(Instant.now(), status.value(), status.getReasonPhrase(), code, message, request.getRequestURI(), traceId);
    }

    public void write(HttpServletRequest request, HttpServletResponse response, HttpStatus status, String code,
                      String message, String outcome) throws IOException {
        if (response.isCommitted()) {
            return;
        }
        response.setStatus(status.value());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setHeader(AuthHttp.CODE_HEADER, code);
        if (outcome != null) {
            response.setHeader(AuthHttp.OUTCOME_HEADER, outcome);
        }
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        objectMapper.writeValue(response.getOutputStream(), body(request, status, code, message));
    }
}

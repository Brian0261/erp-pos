package com.erppos.backend.erp.security.adapter.rest;

import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import com.erppos.backend.erp.security.application.port.SessionQuotaExceededException;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.shared.adapter.rest.ApiError;
import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Respuestas de autenticacion acotadas a {@link AuthController}: 429 (cuota de sesiones) y 503 (almacen de
 * sesiones no disponible). Precede al manejador global para que ninguna indisponibilidad temporal termine en
 * 500 ni en 401. Los cuerpos son genericos y {@code Cache-Control: no-store}.
 */
@RestControllerAdvice(assignableTypes = AuthController.class)
@Order(Ordered.HIGHEST_PRECEDENCE)
public class AuthExceptionAdvice {

    private final ErrorResponseFactory errorResponseFactory;

    public AuthExceptionAdvice(ErrorResponseFactory errorResponseFactory) {
        this.errorResponseFactory = errorResponseFactory;
    }

    @ExceptionHandler(SessionQuotaExceededException.class)
    public ResponseEntity<ApiError> quotaExceeded(SessionQuotaExceededException ex, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                .header(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1, ex.getRetryAfter().toSeconds())))
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(errorResponseFactory.build(request, HttpStatus.TOO_MANY_REQUESTS, "Session creation quota exceeded"));
    }

    @ExceptionHandler(SessionStoreUnavailableException.class)
    public ResponseEntity<ApiError> storeUnavailable(SessionStoreUnavailableException ex, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(errorResponseFactory.build(request, HttpStatus.SERVICE_UNAVAILABLE, "Session service unavailable"));
    }
}

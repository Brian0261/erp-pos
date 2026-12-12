package com.erppos.backend.erp.security.adapter.rest;

import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import com.erppos.backend.erp.security.adapter.security.AuthErrorWriter;
import com.erppos.backend.erp.security.adapter.security.AuthHttp;
import com.erppos.backend.erp.security.application.AuthRejectedException;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Respuestas de autenticacion acotadas a {@link AuthController}. Rechazos definitivos (401, 409, 429, 400, 503
 * LOGIN_BUSY): {@code X-Inktoy-Auth-Outcome: not-applied}. Almacen no disponible (503): {@code not-applied} cuando el
 * rollback esta acreditado y {@code unknown} cuando el commit pudo ocurrir; un 503 sin esa cabecera (p. ej. de un
 * intermediario) NO acredita nada. Nunca {@code Set-Cookie} (invariante I-1). Cuerpos genericos y {@code no-store}.
 */
@RestControllerAdvice(assignableTypes = AuthController.class)
@Order(Ordered.HIGHEST_PRECEDENCE)
public class AuthExceptionAdvice {

    private final AuthErrorWriter writer;

    public AuthExceptionAdvice(AuthErrorWriter writer) {
        this.writer = writer;
    }

    @ExceptionHandler(AuthRejectedException.class)
    public ResponseEntity<AuthErrorWriter.Body> rejected(AuthRejectedException ex, HttpServletRequest request) {
        HttpStatus status = HttpStatus.valueOf(ex.getRejection().httpStatus());
        ResponseEntity.BodyBuilder builder = base(status, ex.getRejection().name(), AuthHttp.NOT_APPLIED);
        if (ex.getRetryAfter() != null) {
            builder.header(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1, ex.getRetryAfter().toSeconds())));
        }
        return builder.body(writer.body(request, status, ex.getRejection().name(), ex.getRejection().message()));
    }

    @ExceptionHandler(SessionStoreUnavailableException.class)
    public ResponseEntity<AuthErrorWriter.Body> storeUnavailable(SessionStoreUnavailableException ex, HttpServletRequest request) {
        HttpStatus status = HttpStatus.SERVICE_UNAVAILABLE;
        return base(status, "AUTH_UNAVAILABLE", ex.isOutcomeUnknown() ? AuthHttp.UNKNOWN : AuthHttp.NOT_APPLIED)
                .body(writer.body(request, status, "AUTH_UNAVAILABLE", "Session service unavailable"));
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<AuthErrorWriter.Body> invalidRequest(Exception ex, HttpServletRequest request) {
        HttpStatus status = HttpStatus.BAD_REQUEST;
        return base(status, "INVALID_REQUEST", AuthHttp.NOT_APPLIED)
                .body(writer.body(request, status, "INVALID_REQUEST", "Invalid request"));
    }

    private static ResponseEntity.BodyBuilder base(HttpStatus status, String code, String outcome) {
        return ResponseEntity.status(status)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .header(AuthHttp.CODE_HEADER, code)
                .header(AuthHttp.OUTCOME_HEADER, outcome);
    }
}

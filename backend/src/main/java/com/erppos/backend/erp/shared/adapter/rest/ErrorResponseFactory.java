package com.erppos.backend.erp.shared.adapter.rest;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.time.Instant;

@Component
public class ErrorResponseFactory {

    public static final String TRACE_ID_ATTRIBUTE = "traceId";

    public ApiError build(HttpServletRequest request, HttpStatus status, String message) {
        return build(request, status, status.getReasonPhrase(), message);
    }

    /** {@code error} es parte del contrato publico: se fija cuando no debe seguir la descripcion de Spring. */
    public ApiError build(HttpServletRequest request, HttpStatus status, String error, String message) {
        String traceId = (String) request.getAttribute(TRACE_ID_ATTRIBUTE);
        return new ApiError(
                Instant.now(),
                status.value(),
                error,
                message,
                request.getRequestURI(),
                traceId == null ? "N/A" : traceId
        );
    }
}


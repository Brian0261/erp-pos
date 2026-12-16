package com.erppos.backend.erp.security.adapter.rest;

import com.erppos.backend.erp.security.adapter.security.AuthHttp;
import com.erppos.backend.erp.security.application.sensitive.SensitiveFailure;
import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.LoggerFactory;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice
@Order(-10)
public class SensitiveFailureAdvice {
    public record Rejection(String code, String traceId) {}

    @ExceptionHandler(SensitiveFailure.class)
    ResponseEntity<Rejection> handle(SensitiveFailure ex, HttpServletRequest request) {
        String trace = (String) request.getAttribute(ErrorResponseFactory.TRACE_ID_ATTRIBUTE);
        LoggerFactory.getLogger("security.sensitive").info("Sensitive action rejected reason={} trace={}", ex.getMessage(), trace);
        var response = ResponseEntity.status(ex.status()).header(AuthHttp.CODE_HEADER, ex.getMessage())
                .header(org.springframework.http.HttpHeaders.CACHE_CONTROL, "no-store")
                .header(AuthHttp.OUTCOME_HEADER, ex.unknown() ? AuthHttp.UNKNOWN : AuthHttp.NOT_APPLIED);
        if (ex.retryAfter() > 0) response.header("Retry-After", Long.toString(ex.retryAfter()));
        return response.body(new Rejection(ex.getMessage(), trace));
    }
}

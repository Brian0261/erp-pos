package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;

import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.stereotype.Component;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * 403 generico. Un fallo CSRF ({@link CsrfException}: token ausente o distinto) se distingue de la autorizacion con
 * el codigo {@code CSRF_REJECTED}; ninguno revela mas. La peticion no llego al controlador ({@code not-applied}).
 * Es el unico manejador usado por {@code CsrfFilter} y por {@code ExceptionTranslationFilter}.
 */
@Component
public class RestAccessDeniedHandler implements AccessDeniedHandler {

    private final AuthErrorWriter writer;

    public RestAccessDeniedHandler(AuthErrorWriter writer) {
        this.writer = writer;
    }

    @Override
    public void handle(HttpServletRequest request, HttpServletResponse response, AccessDeniedException ex)
            throws IOException, ServletException {
        boolean csrf = ex instanceof CsrfException;
        writer.write(request, response, HttpStatus.FORBIDDEN, csrf ? "CSRF_REJECTED" : "FORBIDDEN",
                csrf ? "CSRF validation failed" : "Forbidden", AuthHttp.NOT_APPLIED);
    }
}

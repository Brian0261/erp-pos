package com.erppos.backend.erp.security.adapter.security;

import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Resolvedor del token CSRF SOLO por cabecera. El resolvedor por defecto de Spring Security recurre a
 * {@code request.getParameter("_csrf")}, lo que aceptaria tokens de formulario y forzaria el parseo del cuerpo
 * (p. ej. multipart) antes de la autorizacion. Aqui exactamente UNA cabecera {@code X-XSRF-TOKEN} en formato canonico
 * (43 caracteres base64url); cualquier otra forma resuelve a null (token ausente). Sin enmascarado: se evaluo y no
 * aporta frente a BREACH con las mitigaciones documentadas (sin compresion en /auth, sin reflejo, Fetch Metadata).
 */
public class HeaderOnlyCsrfTokenRequestHandler extends CsrfTokenRequestAttributeHandler {

    private static final Pattern CANONICAL = Pattern.compile("^[A-Za-z0-9_-]{43}$");

    @Override
    public String resolveCsrfTokenValue(HttpServletRequest request, CsrfToken csrfToken) {
        List<String> values = Collections.list(request.getHeaders(AuthHttp.CSRF_HEADER));
        if (values.size() != 1 || !CANONICAL.matcher(values.get(0)).matches()) {
            return null;
        }
        return values.get(0);
    }
}

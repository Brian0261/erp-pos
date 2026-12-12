package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;
import java.util.Collections;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Primer control propio, ANTES de leer cookies, tocar la base de datos o parsear cuerpos (SEC-SESSION-1D):
 * <ul>
 *   <li>Origin: en metodos no seguros exactamente UNA cabecera igual al origen del ERP; si aparece en cualquier otro
 *       metodo debe cumplir lo mismo. {@code Origin: null}, duplicados, vacios u otros origenes (incluso same-site
 *       no autorizados) se rechazan.</li>
 *   <li>Fetch Metadata: {@code Sec-Fetch-Site} presente debe ser exactamente {@code same-origin} (no {@code none},
 *       no {@code same-site}); {@code Sec-Fetch-Mode: navigate} se rechaza. Duplicados se rechazan.</li>
 *   <li>Login y descarte (sin pre-sesion, por lo que no hay token CSRF): Content-Type estrictamente JSON UTF-8.</li>
 * </ul>
 * Las lecturas publicas (Storefront SSR y health) no pasan por navegador y quedan exentas. Un rechazo no escribe nada,
 * no cuenta como actividad y no emite cookies.
 */
@Component
public class RequestOriginGuardFilter extends OncePerRequestFilter {

    private final AuthSecuritySettings settings;
    private final AuthErrorWriter writer;
    private final SecurityAuditLogger audit;

    public RequestOriginGuardFilter(AuthSecuritySettings settings, AuthErrorWriter writer, SecurityAuditLogger audit) {
        this.settings = settings;
        this.writer = writer;
        this.audit = audit;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !AuthHttp.pathOf(request).startsWith("/api/") || AuthHttp.isPublicRead(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String violation = violation(request);
        if (violation != null) {
            audit.guardRejected(violation);
            boolean contentType = violation.startsWith("content-type");
            writer.write(request, response, contentType ? HttpStatus.UNSUPPORTED_MEDIA_TYPE : HttpStatus.FORBIDDEN,
                    contentType ? "UNSUPPORTED_MEDIA_TYPE" : "ORIGIN_REJECTED",
                    contentType ? "Unsupported media type" : "Request origin rejected", AuthHttp.NOT_APPLIED);
            return;
        }
        chain.doFilter(request, response);
    }

    private String violation(HttpServletRequest request) {
        boolean unsafe = !AuthHttp.isSafeMethod(request.getMethod());
        List<String> origins = values(request, "Origin");
        if (origins.size() > 1 || (unsafe && origins.isEmpty())
                || (origins.size() == 1 && !origins.get(0).equals(settings.publicOrigin()))) {
            return "origin";
        }
        List<String> site = values(request, "Sec-Fetch-Site");
        if (site.size() > 1 || (site.size() == 1 && !"same-origin".equals(site.get(0)))) {
            return "fetch-site";
        }
        List<String> mode = values(request, "Sec-Fetch-Mode");
        if (mode.size() > 1 || (mode.size() == 1 && "navigate".equalsIgnoreCase(mode.get(0)))) {
            return "fetch-mode";
        }
        if (unsafe && ("/api/v1/auth/login".equals(AuthHttp.pathOf(request))
                || AuthHttp.DISCARD_PATH.equals(AuthHttp.pathOf(request))) && !strictJson(request)) {
            return "content-type";
        }
        return null;
    }

    private static boolean strictJson(HttpServletRequest request) {
        List<String> types = values(request, "Content-Type");
        if (types.size() != 1) {
            return false;
        }
        try {
            MediaType type = MediaType.parseMediaType(types.get(0));
            boolean charsetOk = type.getParameters().isEmpty()
                    || (type.getParameters().size() == 1 && type.getCharset() != null
                    && "UTF-8".equalsIgnoreCase(type.getCharset().name()));
            return "application".equalsIgnoreCase(type.getType()) && "json".equalsIgnoreCase(type.getSubtype()) && charsetOk;
        } catch (InvalidMediaTypeException ex) {
            return false;
        }
    }

    private static List<String> values(HttpServletRequest request, String name) {
        return Collections.list(request.getHeaders(name));
    }
}

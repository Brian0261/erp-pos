package com.erppos.backend.erp.security.adapter.security;

import java.io.IOException;

import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import com.erppos.backend.erp.security.adapter.security.SessionCookieAuthenticationFilter.ActivityCandidate;
import com.erppos.backend.erp.security.application.SessionAdmissionService;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Registra actividad SOLO cuando la peticion supero origen, vinculacion, CSRF y autorizacion de URL (este filtro va
 * despues de {@code AuthorizationFilter}) y termino sin excepcion y sin 401/403 (que incluye la denegacion de
 * seguridad a nivel de metodo). El instante registrado es el de la admision (la actividad real), no el del
 * procesamiento tardio. Las peticiones rechazadas jamas extienden la inactividad; no hay polling ni heartbeat.
 */
@Component
public class SessionActivityFilter extends OncePerRequestFilter {

    private final SessionAdmissionService admissionService;

    public SessionActivityFilter(SessionAdmissionService admissionService) {
        this.admissionService = admissionService;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        chain.doFilter(request, response);
        Object candidate = request.getAttribute(SessionCookieAuthenticationFilter.ACTIVITY_ATTRIBUTE);
        int status = response.getStatus();
        if (candidate instanceof ActivityCandidate activity && status != 401 && status != 403) {
            admissionService.recordActivity(activity.sessionId(), activity.admittedAt());
        }
    }
}

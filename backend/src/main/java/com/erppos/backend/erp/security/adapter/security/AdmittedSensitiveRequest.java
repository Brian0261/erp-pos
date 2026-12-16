package com.erppos.backend.erp.security.adapter.security;

import com.erppos.backend.erp.security.application.login.ClientAddressResolver;
import com.erppos.backend.erp.security.application.port.SensitiveRequest;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.PresentedCredential;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.Actor;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;
import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@Component
public class AdmittedSensitiveRequest implements SensitiveRequest {
    private final HttpServletRequest http;
    private final ClientAddressResolver addresses;

    public AdmittedSensitiveRequest(HttpServletRequest http, ClientAddressResolver addresses) {
        this.http = http;
        this.addresses = addresses;
    }

    @Override public Actor actor() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated() || !(auth.getPrincipal() instanceof ErpUserDetails p)
                || p.getSessionId() == null || p.getBindingId() == null) throw reject(401, "SESSION_INVALID");
        if (!p.getBindingId().toString().equalsIgnoreCase(http.getHeader(AuthHttp.BINDING_HEADER)))
            throw reject(409, "AUTH_SESSION_MISMATCH");
        return new Actor(p.getId(), p.getSessionId(), p.getBindingId(), p.getSecurityVersion(),
                p.getRoles().contains(RoleName.ADMIN));
    }

    @Override public String source() { return addresses.resolve(http); }
    @Override public UUID traceId() { return UUID.fromString((String) http.getAttribute(ErrorResponseFactory.TRACE_ID_ATTRIBUTE)); }
    @Override public PresentedCredential presentedCredential() {
        if (http.getAttribute(SessionCookieAuthenticationFilter.REAUTH_CREDENTIAL) instanceof PresentedCredential credential) {
            return credential;
        }
        throw reject(401, "SESSION_INVALID");
    }
}

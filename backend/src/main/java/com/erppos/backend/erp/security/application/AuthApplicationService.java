package com.erppos.backend.erp.security.application;

import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.InternalAuthenticationServiceException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.authentication.AccountStatusException;
import org.springframework.stereotype.Service;

import com.erppos.backend.erp.security.adapter.security.ErpUserDetails;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.AuthSessionStore.SessionCreation;
import com.erppos.backend.erp.security.application.port.SessionQuotaExceededException;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.SecurityUser;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;
import com.erppos.backend.erp.security.infrastructure.session.PersistenceFailureClassifier;

@Service
public class AuthApplicationService {

    private final AuthenticationManager authenticationManager;
    private final JwtTokenService jwtTokenService;
    private final AuthSessionStore sessionStore;
    private final SecurityAuditLogger audit;

    public AuthApplicationService(AuthenticationManager authenticationManager, JwtTokenService jwtTokenService,
                                  AuthSessionStore sessionStore, SecurityAuditLogger audit) {
        this.authenticationManager = authenticationManager;
        this.jwtTokenService = jwtTokenService;
        this.sessionStore = sessionStore;
        this.audit = audit;
    }

    /**
     * 1) BCrypt fuera de cualquier transaccion; 2) transaccion corta del almacen (lock del usuario, cuenta activa,
     * version capturada, cuota, INSERT); 3) el JWT se firma solo despues del commit.
     */
    public AuthResult login(String usernameOrEmail, String password) {
        Authentication authentication;
        try {
            authentication = authenticationManager.authenticate(
                    new UsernamePasswordAuthenticationToken(usernameOrEmail, password));
        } catch (AccountStatusException ex) {
            // Cuenta inactiva/bloqueada/expirada verificada DESPUES de la contrasena: misma respuesta generica.
            audit.loginRejected("ACCOUNT_STATUS");
            throw new BadCredentialsException("Invalid credentials");
        } catch (BadCredentialsException ex) {
            audit.loginRejected("BAD_CREDENTIALS");
            throw new BadCredentialsException("Invalid credentials");
        } catch (InternalAuthenticationServiceException ex) {
            if (PersistenceFailureClassifier.isTransient(ex)) {
                audit.storeUnavailable("login-authenticate");
                throw new SessionStoreUnavailableException("Authentication store unavailable", ex);
            }
            throw ex;
        } catch (AuthenticationException ex) {
            audit.loginRejected("AUTHENTICATION_ERROR");
            throw new BadCredentialsException("Invalid credentials");
        }

        ErpUserDetails user = (ErpUserDetails) authentication.getPrincipal();
        SessionCreation created;
        try {
            created = sessionStore.create(user.getId(), user.getSecurityVersion());
        } catch (SessionStoreUnavailableException ex) {
            audit.storeUnavailable("login-create-session");
            throw ex;
        }
        switch (created.outcome()) {
            case ACCOUNT_STALE -> {
                // La cuenta cambio (version/estado) entre la autenticacion y el commit: no se adopta una version nueva.
                audit.loginRejected("STALE_ACCOUNT_STATE");
                throw new BadCredentialsException("Invalid credentials");
            }
            case QUOTA_EXCEEDED -> {
                audit.loginRejected("SESSION_QUOTA");
                throw new SessionQuotaExceededException(created.retryAfter());
            }
            default -> {
                // CREATED: ya confirmada en PostgreSQL; ahora se firma la credencial.
            }
        }
        String token = jwtTokenService.issue(user.getId(), created.sessionId(), created.createdAt(), created.expiresAt());
        audit.loginSucceeded(user.getId(), created.sessionId());
        return new AuthResult(token, created.expiresAt(), user.toDomain());
    }

    /** Revoca solo la sesion del principal admitido (sin identificadores del cliente). Idempotente. */
    public void logout(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof ErpUserDetails user)
                || user.getSessionId() == null) {
            throw new BadCredentialsException("Unauthorized");
        }
        boolean effective = sessionStore.revoke(user.getSessionId(), user.getId());
        audit.sessionRevoked(user.getId(), user.getSessionId(), effective, "LOGOUT");
    }

    public SecurityUser currentUser(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof ErpUserDetails userDetails)) {
            throw new BadCredentialsException("Unauthorized");
        }
        return userDetails.toDomain();
    }
}

package com.erppos.backend.erp.security.application.login;

import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.infrastructure.session.PersistenceFailureClassifier;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import javax.crypto.Mac;

import org.springframework.stereotype.Component;

import com.erppos.backend.erp.security.application.AuthRejectedException;
import com.erppos.backend.erp.security.application.AuthRejection;
import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.port.LoginThrottleStore;
import com.erppos.backend.erp.security.application.port.LoginThrottleStore.Decision;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.persistence.UserJpaRepository;

/**
 * R-2: limite de intentos de login por cuenta, cuenta+origen y origen (ventanas fijas, intentos autorizados, sin
 * reembolsos). Las claves son cubetas {@code u32(HMAC-SHA256(AUTH_THROTTLE_KEY, ambito 0x00 material)) & mascara}: ni
 * identificadores ni IP en claro; las colisiones pueden perjudicar la disponibilidad de otro usuario (riesgo
 * documentado: el espacio es finito, no elimina saturacion ni bloqueo malicioso). username y email comparten limite
 * porque una cuenta unica se identifica por su UUID (misma derivacion que el login: {@code upper()} de PostgreSQL);
 * un identificador desconocido o ambiguo usa su forma en mayusculas.
 */
@Component
public class LoginThrottleService {

    static final int ACCOUNT_BITS = 16;
    static final int ACCOUNT_SOURCE_BITS = 18;
    static final int SOURCE_BITS = 16;

    /** Resultado de admitir un intento: la cuenta contabilizada, para contrastarla con el principal autenticado. */
    public record Ticket(String accountMaterial) {
        public boolean matchesPrincipal(UUID userId) {
            return accountMaterial.equals("u:" + userId);
        }
    }

    private final LoginThrottleStore store;
    private final UserJpaRepository users;
    private final AuthSecuritySettings settings;
    private final SecurityAuditLogger audit;

    public LoginThrottleService(LoginThrottleStore store, UserJpaRepository users, AuthSecuritySettings settings,
                                SecurityAuditLogger audit) {
        this.store = store;
        this.users = users;
        this.settings = settings;
        this.audit = audit;
    }

    public Ticket admit(String identifier, String sourceMaterial) {
        String account = accountMaterial(identifier);
        Decision decision = store.attempt(
                bucket("acct", account, ACCOUNT_BITS),
                bucket("acct-src", account + '\u0000' + sourceMaterial, ACCOUNT_SOURCE_BITS),
                bucket("src", sourceMaterial, SOURCE_BITS));
        if (!decision.allowed()) {
            audit.throttled(decision.blockedScope().name());
            throw new AuthRejectedException(AuthRejection.LOGIN_THROTTLED, decision.retryAfter());
        }
        return new Ticket(account);
    }

    public Decision admitSensitive(UUID userId, String source) {
        String account = "u:" + userId;
        Decision decision = store.attemptSensitive(
                bucket("reauth/v1/acct", account, ACCOUNT_BITS),
                bucket("reauth/v1/acct-src", account + '\u0000' + source, ACCOUNT_SOURCE_BITS),
                bucket("reauth/v1/src", source, SOURCE_BITS));
        if (!decision.allowed()) audit.throttled("sensitive-" + decision.blockedScope().name());
        return decision;
    }

    String accountMaterial(String identifier) {
        List<UUID> ids;
        try {
            ids = users.findIdsByIdentifier(identifier);
        } catch (RuntimeException ex) {
            // Antes de cualquier BCrypt o escritura: una indisponibilidad transitoria falla cerrada con 503, nunca 500.
            if (PersistenceFailureClassifier.isTransient(ex) || ex instanceof org.springframework.transaction.TransactionException) {
                throw new SessionStoreUnavailableException("Account lookup unavailable", ex, false);
            }
            throw ex;
        }
        return ids.size() == 1 ? "u:" + ids.get(0) : "i:" + identifier.toUpperCase(Locale.ROOT);
    }

    int bucket(String label, String material, int bits) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(settings.throttleKey());
            mac.update(label.getBytes(StandardCharsets.US_ASCII));
            mac.update((byte) 0);
            byte[] digest = mac.doFinal(material.getBytes(StandardCharsets.UTF_8));
            return (int) (ByteBuffer.wrap(digest, 0, 4).getInt() & ((1L << bits) - 1));
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("HMAC-SHA256 unavailable", ex);
        }
    }
}

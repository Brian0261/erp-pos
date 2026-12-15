package com.erppos.backend.erp.security.application;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.EnumMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.erppos.backend.erp.security.domain.session.AdmissionDecision;

/**
 * Auditoria de autenticacion con campos controlados. NUNCA registra JWT, Authorization, contrasenas, hashes,
 * secretos, username/email introducidos ni identificadores de sesion reutilizables: la correlacion usa
 * {@code sessionRef} (SHA-256 truncado). Los eventos de exito se emiten DESPUES del commit. Los rechazos de
 * admision se agregan en un resumen periodico para no inundar los logs.
 */
@Component
public class SecurityAuditLogger {

    private static final Logger LOGGER = LoggerFactory.getLogger("security.audit");

    private final Map<AdmissionDecision, AtomicLong> rejected = new EnumMap<>(AdmissionDecision.class);
    private final Map<String, AtomicLong> guardRejections = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, AtomicLong> throttled = new java.util.concurrent.ConcurrentHashMap<>();
    private final AtomicLong unavailable = new AtomicLong();
    private final AtomicLong touchFailures = new AtomicLong();
    private final AtomicLong touchDrops = new AtomicLong();
    private final AtomicLong touchBatchFailures = new AtomicLong();
    private final AtomicLong touchBatchLostSessions = new AtomicLong();

    public SecurityAuditLogger() {
        for (AdmissionDecision decision : AdmissionDecision.values()) {
            rejected.put(decision, new AtomicLong());
        }
    }

    public static String sessionRef(UUID sessionId) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(sessionId.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 8);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    public void loginSucceeded(UUID userId, UUID sessionId) {
        LOGGER.info("event=login outcome=success userId={} sessionRef={}", userId, sessionRef(sessionId));
    }

    public void loginRejected(String reason) {
        LOGGER.info("event=login outcome=rejected reason={}", reason);
    }

    public void sessionRevoked(UUID userId, UUID sessionId, boolean effective, String reason) {
        LOGGER.info("event=session_revoked actorUserId={} affectedUserId={} sessionRef={} effective={} reason={}",
                userId, userId, sessionRef(sessionId), effective, reason);
    }

    public void admissionRejected(AdmissionDecision decision) {
        rejected.get(decision).incrementAndGet();
        LOGGER.debug("event=admission outcome=rejected cause={}", decision);
    }

    /** Rechazo previo a la admision (origen, Fetch Metadata, Authorization legacy, credencial malformada, vinculacion...). Solo contadores. */
    public void guardRejected(String reason) {
        guardRejections.computeIfAbsent(reason, k -> new AtomicLong()).incrementAndGet();
        LOGGER.debug("event=guard outcome=rejected reason={}", reason);
    }

    /** Login rechazado por limite (ambito sin identificadores ni direcciones). */
    public void throttled(String scope) {
        throttled.computeIfAbsent(scope, k -> new AtomicLong()).incrementAndGet();
        LOGGER.info("event={} outcome=throttled scope={}", scope.startsWith("sensitive-") ? "sensitive" : "login", scope);
    }

    public void credentialDiscarded(boolean cleared) {
        LOGGER.info("event=credential_discard cleared={}", cleared);
    }

    public void storeUnavailable(String operation) {
        unavailable.incrementAndGet();
        LOGGER.warn("event=store_unavailable operation={}", operation);
    }

    public void touchFailed(UUID sessionId, String errorClass) {
        touchFailures.incrementAndGet();
        LOGGER.warn("event=touch_failed sessionRef={} error={}", sessionRef(sessionId), errorClass);
    }

    /** Solo cuenta (sin una linea por fallo): el resumen por minuto lo informa y evita inundar el log durante una caida. */
    public void touchBatchFailed(int sessions, String errorClass) {
        touchBatchFailures.incrementAndGet();
        touchBatchLostSessions.addAndGet(sessions);
        touchFailures.incrementAndGet();
    }

    public void touchDropped(long count) {
        touchDrops.addAndGet(count);
    }

    /** Resumen por minuto con contadores por causa (sin identificadores). */
    @Scheduled(fixedDelay = 60_000, initialDelay = 60_000)
    public void flushSummary() {
        StringBuilder summary = new StringBuilder();
        long total = 0;
        for (Map.Entry<AdmissionDecision, AtomicLong> entry : rejected.entrySet()) {
            long count = entry.getValue().getAndSet(0);
            if (count > 0) {
                summary.append(' ').append(entry.getKey()).append('=').append(count);
                total += count;
            }
        }
        for (Map.Entry<String, AtomicLong> entry : guardRejections.entrySet()) {
            long count = entry.getValue().getAndSet(0);
            if (count > 0) {
                summary.append(' ').append(entry.getKey()).append('=').append(count);
                total += count;
            }
        }
        if (total > 0) {
            LOGGER.info("event=admission_summary windowSeconds=60{}", summary);
        }
        long failedBatches = touchBatchFailures.getAndSet(0);
        long lost = touchBatchLostSessions.getAndSet(0);
        long dropped = touchDrops.getAndSet(0);
        if (failedBatches > 0 || dropped > 0) {
            LOGGER.warn("event=touch_summary windowSeconds=60 failedBatches={} lostTouches={} droppedBySaturation={}",
                    failedBatches, lost, dropped);
        }
    }
}

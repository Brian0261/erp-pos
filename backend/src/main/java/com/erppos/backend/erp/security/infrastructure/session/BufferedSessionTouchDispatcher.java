package com.erppos.backend.erp.security.infrastructure.session;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionTouchDispatcher;

/**
 * Touch deduplicado y por lotes. Garantias:
 * <ul>
 *   <li>{@link #touch} solo registra {@code id -> instante de actividad real} (el maximo si se repite) en un mapa
 *       acotado: O(1), sin bloquear ni tocar la base de datos.</li>
 *   <li>El vaciado NO es actividad: se persiste el instante de actividad registrado (nunca el del vaciado), y la
 *       vigencia (revocacion, version, cuenta, expiracion absoluta e inactividad) se reevalua al ejecutar con el
 *       reloj vigente. Una actividad vieja no se convierte en reciente por procesarse tarde.</li>
 *   <li>Un unico hilo demonio vacia cada {@code flushInterval} con UNA sentencia por hasta {@code batchSize} sesiones,
 *       como maximo 20 lotes por vaciado, usando como mucho UNA conexion a la vez.</li>
 *   <li>Saturacion: con {@code maxPending} sesiones distintas pendientes, el touch de una sesion nueva se descarta y
 *       se cuenta. Fallo del almacen: el lote fallido se descarta (sin reintento), el vaciado se detiene y el resto
 *       queda pendiente para el siguiente intervalo. Cierre o reinicio: lo pendiente se pierde.</li>
 *   <li>Toda perdida es conservadora: la sesion puede expirar antes por inactividad; nunca se prolonga ni se revive.
 *       No hay un limite temporal garantizado para ese adelanto cuando el almacen falla o se satura.</li>
 * </ul>
 */
public final class BufferedSessionTouchDispatcher implements SessionTouchDispatcher, AutoCloseable {

    private static final int MAX_BATCHES_PER_FLUSH = 20;

    private final AuthSessionStore store;
    private final SecurityAuditLogger audit;
    private final int maxPending;
    private final int batchSize;
    private final Map<UUID, Instant> pending = new ConcurrentHashMap<>();
    private final AtomicLong droppedSinceFlush = new AtomicLong();
    private final AtomicLong droppedTotal = new AtomicLong();
    private final ScheduledExecutorService flusher;

    public BufferedSessionTouchDispatcher(AuthSessionStore store, SecurityAuditLogger audit, int maxPending, int batchSize,
                                          Duration flushInterval) {
        this.store = store;
        this.audit = audit;
        this.maxPending = maxPending;
        this.batchSize = batchSize;
        this.flusher = Executors.newSingleThreadScheduledExecutor(runnable -> {
            Thread thread = new Thread(runnable, "session-touch-flush");
            thread.setDaemon(true);
            return thread;
        });
        long millis = Math.max(1, flushInterval.toMillis());
        this.flusher.scheduleWithFixedDelay(this::flushQuietly, millis, millis, TimeUnit.MILLISECONDS);
    }

    @Override
    public void touch(UUID sessionId, Instant activityAt) {
        // Cota blanda: bajo concurrencia puede superarse por el numero de hilos activos, nunca de forma no acotada.
        if (pending.size() >= maxPending && !pending.containsKey(sessionId)) {
            droppedSinceFlush.incrementAndGet();
            droppedTotal.incrementAndGet();
            return;
        }
        pending.merge(sessionId, activityAt, (a, b) -> a.isAfter(b) ? a : b);
    }

    /** Vacia el mapa ahora (el hilo programado lo invoca; las pruebas lo invocan de forma determinista). */
    public void flushNow() {
        boolean failed = false;
        for (int batchNumber = 0; batchNumber < MAX_BATCHES_PER_FLUSH && !failed && !pending.isEmpty(); batchNumber++) {
            Map<UUID, Instant> batch = new HashMap<>(batchSize * 2);
            for (UUID id : pending.keySet()) {
                if (batch.size() >= batchSize) {
                    break;
                }
                Instant activityAt = pending.remove(id);
                if (activityAt != null) {
                    batch.put(id, activityAt);
                }
            }
            if (batch.isEmpty()) {
                break;
            }
            try {
                store.touchAll(batch);
            } catch (RuntimeException ex) {
                audit.touchBatchFailed(batch.size(), ex.getClass().getSimpleName());
                failed = true;
            }
        }
        long skipped = droppedSinceFlush.getAndSet(0);
        if (skipped > 0) {
            audit.touchDropped(skipped);
        }
    }

    /** Sesiones pendientes de vaciado (metrica y pruebas). */
    public int pendingCount() {
        return pending.size();
    }

    /** Touches descartados por saturacion desde el arranque (metrica y pruebas). */
    public long droppedTotal() {
        return droppedTotal.get();
    }

    private void flushQuietly() {
        try {
            flushNow();
        } catch (RuntimeException ex) {
            // Nunca debe morir el hilo programado.
            audit.touchBatchFailed(0, ex.getClass().getSimpleName());
        }
    }

    @Override
    public void close() {
        flusher.shutdown();
    }
}

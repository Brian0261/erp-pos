package com.erppos.backend.erp.security.application.login;

import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.springframework.stereotype.Component;

import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;

/**
 * Capacidad acotada de logins simultaneos por instancia. El permiso se adquiere ANTES de cualquier consulta o BCrypt y
 * cubre throttle, resolucion de cuenta, BCrypt y la transaccion de sesion (secuenciales: a lo sumo {@code permits}
 * conexiones a la vez). La espera tiene un tope de tiempo Y un tope de solicitantes esperando: un timeout por si
 * solo no limita el tamano de la cola. Sin permiso: {@link LoginBusyException} (503), sin contabilidad ni efectos.
 */
@Component
public class LoginPermitGate {

    private final Semaphore permits;
    private final Semaphore sensitive;
    private final AtomicInteger waiting = new AtomicInteger();
    private final int maxWaiting;
    private final long waitNanos;

    public LoginPermitGate(AuthSecuritySettings settings) {
        this.permits = new Semaphore(settings.permits(), true);
        sensitive = new Semaphore(settings.permits() > 1 ? 1 : 0);
        this.maxWaiting = settings.maxWaiting();
        this.waitNanos = settings.permitWait().toNanos();
    }

    public Permit acquire() {
        if (tryFair()) {
            return new Permit(permits);
        }
        if (waiting.incrementAndGet() > maxWaiting) {
            waiting.decrementAndGet();
            throw new LoginBusyException();
        }
        try {
            if (permits.tryAcquire(waitNanos, TimeUnit.NANOSECONDS)) {
                return new Permit(permits);
            }
            throw new LoginBusyException();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new LoginBusyException();
        } finally {
            waiting.decrementAndGet();
        }
    }

    // Timed acquisition with zero wait respects queued logins, unlike naked tryAcquire().
    private boolean tryFair() {
        try {
            return permits.tryAcquire(0, TimeUnit.NANOSECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new LoginBusyException();
        }
    }

    public Permit acquireSensitive() {
        if (!sensitive.tryAcquire()) throw new LoginBusyException();
        boolean acquired = false;
        try {
            if (waiting.get() != 0 || !tryFair()) throw new LoginBusyException();
            acquired = true;
            return new Permit(permits, sensitive);
        } finally {
            if (!acquired) sensitive.release();
        }
    }

    /** Permisos libres ahora mismo (observabilidad y pruebas). */
    public int availablePermits() {
        return permits.availablePermits();
    }

    public int waiting() {
        return waiting.get();
    }

    public static final class Permit implements AutoCloseable {
        private final Semaphore[] semaphores;
        private boolean released;

        private Permit(Semaphore... semaphores) {
            this.semaphores = semaphores;
        }

        @Override
        public void close() {
            if (!released) {
                released = true;
                for (Semaphore semaphore : semaphores) semaphore.release();
            }
        }
    }
}

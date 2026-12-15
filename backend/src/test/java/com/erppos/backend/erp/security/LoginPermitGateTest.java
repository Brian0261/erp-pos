package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;

import com.erppos.backend.erp.security.application.login.LoginBusyException;
import com.erppos.backend.erp.security.application.login.LoginPermitGate;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecurityProperties;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;

/** R-2: capacidad acotada de logins; la cola tambien esta acotada (un timeout por si solo no limita la cola). */
class LoginPermitGateTest {

    @Test
    void sensitiveWorkCannotMonopolizeLogin() {
        var gate = gate(4, 0, Duration.ZERO);
        try (var sensitive = gate.acquireSensitive()) {
            assertThatThrownBy(gate::acquireSensitive).isInstanceOf(LoginBusyException.class);
            try (var a = gate.acquire(); var b = gate.acquire(); var c = gate.acquire()) {
                assertThat(gate.availablePermits()).isZero();
                assertThatThrownBy(gate::acquire).isInstanceOf(LoginBusyException.class);
            }
        }
        assertThat(gate.availablePermits()).isEqualTo(4);
        var single = gate(1, 0, Duration.ZERO);
        assertThatThrownBy(single::acquireSensitive).isInstanceOf(LoginBusyException.class);
        try (var login = single.acquire()) { assertThat(single.availablePermits()).isZero(); }
    }

    private static LoginPermitGate gate(int permits, int maxWaiting, Duration wait) {
        AuthSecurityProperties p = TestAuthSettings.properties();
        p.getThrottle().setPermits(permits);
        p.getThrottle().setMaxWaiting(maxWaiting);
        p.getThrottle().setPermitWait(wait);
        return new LoginPermitGate(new AuthSecuritySettings(p));
    }

    @Test
    void permitsAreBoundedAndReleasedOnClose() {
        LoginPermitGate gate = gate(2, 0, Duration.ZERO);
        LoginPermitGate.Permit a = gate.acquire();
        LoginPermitGate.Permit b = gate.acquire();
        assertThat(gate.availablePermits()).isZero();
        assertThatThrownBy(gate::acquire).isInstanceOf(LoginBusyException.class);
        a.close();
        a.close(); // idempotent: never releases twice
        assertThat(gate.availablePermits()).isEqualTo(1);
        b.close();
        assertThat(gate.availablePermits()).isEqualTo(2);
    }

    @Test
    void aWaiterBeyondTheWaitingBoundIsRejectedAtOnceWithoutQueueing() throws Exception {
        LoginPermitGate gate = gate(1, 1, Duration.ofSeconds(5));
        LoginPermitGate.Permit held = gate.acquire();
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch started = new CountDownLatch(1);
            Future<String> first = pool.submit(() -> {
                started.countDown();
                try (LoginPermitGate.Permit permit = gate.acquire()) {
                    return "acquired";
                }
            });
            started.await();
            while (gate.waiting() < 1) {
                Thread.onSpinWait();
            }
            long begin = System.nanoTime();
            assertThatThrownBy(gate::acquire).isInstanceOf(LoginBusyException.class);
            assertThat(Duration.ofNanos(System.nanoTime() - begin)).isLessThan(Duration.ofSeconds(2));
            assertThat(gate.waiting()).isEqualTo(1);
            held.close();
            assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo("acquired");
            assertThat(gate.waiting()).isZero();
            assertThat(gate.availablePermits()).isEqualTo(1);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void aWaiterThatTimesOutIsRejectedAndNoLongerCounted() {
        LoginPermitGate gate = gate(1, 4, Duration.ofMillis(50));
        try (LoginPermitGate.Permit held = gate.acquire()) {
            assertThatThrownBy(gate::acquire).isInstanceOf(LoginBusyException.class);
            assertThat(gate.waiting()).isZero();
        }
        assertThat(gate.availablePermits()).isEqualTo(1);
    }
}

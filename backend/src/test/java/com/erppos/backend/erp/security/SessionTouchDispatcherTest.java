package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import com.erppos.backend.erp.security.application.SecurityAuditLogger;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.infrastructure.session.BufferedSessionTouchDispatcher;

/**
 * SEC-SESSION-1C: el touch por lotes nunca espera, deduplica conservando el instante de actividad real, esta acotado
 * y absorbe fallos del almacen sin reintentos ilimitados. Sin sleeps: el vaciado se invoca de forma determinista.
 */
class SessionTouchDispatcherTest {

    private static final Instant T0 = Instant.parse("2030-01-01T10:00:00Z");

    private final AuthSessionStore store = mock(AuthSessionStore.class);
    private final SecurityAuditLogger audit = new SecurityAuditLogger();

    /** Intervalo de una hora: solo el vaciado manual y determinista escribe en el almacen. */
    private BufferedSessionTouchDispatcher dispatcher(int maxPending, int batchSize) {
        return new BufferedSessionTouchDispatcher(store, audit, maxPending, batchSize, Duration.ofHours(1));
    }

    @SuppressWarnings("unchecked")
    private List<Map<UUID, Instant>> writtenBatches() {
        ArgumentCaptor<Map<UUID, Instant>> captor = ArgumentCaptor.forClass(Map.class);
        verify(store, atLeastOnce()).touchAll(captor.capture());
        return new ArrayList<>(captor.getAllValues().stream().map(HashMap::new).toList());
    }

    @Test
    void touchOnlyRegistersAndNothingIsWrittenUntilTheFlush() {
        try (BufferedSessionTouchDispatcher dispatcher = dispatcher(100, 50)) {
            UUID id = UUID.randomUUID();
            for (int i = 0; i < 1_000; i++) {
                dispatcher.touch(id, T0);
            }
            assertEquals(1, dispatcher.pendingCount());
            verify(store, never()).touchAll(anyMap());
        }
    }

    @Test
    void repeatedTouchesAreCoalescedKeepingTheLatestRealActivityAndWrittenInBatches() {
        try (BufferedSessionTouchDispatcher dispatcher = dispatcher(1_000, 3)) {
            Map<UUID, Instant> expected = new HashMap<>();
            for (int i = 0; i < 7; i++) {
                UUID id = UUID.randomUUID();
                dispatcher.touch(id, T0.plusSeconds(10));
                dispatcher.touch(id, T0.plusSeconds(30)); // later real activity wins
                dispatcher.touch(id, T0.plusSeconds(20)); // out-of-order arrival never moves it back
                expected.put(id, T0.plusSeconds(30));
            }
            dispatcher.flushNow();
            List<Map<UUID, Instant>> batches = writtenBatches();
            Map<UUID, Instant> written = new HashMap<>();
            for (Map<UUID, Instant> batch : batches) {
                assertTrue(batch.size() <= 3, "a batch never exceeds the configured size");
                written.putAll(batch);
            }
            assertEquals(3, batches.size(), "7 distinct sessions at 3 per statement need 3 statements, not 21 writes");
            assertEquals(expected, written);
            assertEquals(0, dispatcher.pendingCount());
        }
    }

    @Test
    void theFlushItselfIsNeverActivityAnEmptyBufferWritesNothing() {
        try (BufferedSessionTouchDispatcher dispatcher = dispatcher(10, 5)) {
            dispatcher.flushNow();
            dispatcher.flushNow();
            verify(store, never()).touchAll(anyMap());
        }
    }

    @Test
    void saturationDropsOnlyNewSessionsCountsThemAndStillUpdatesTheActivityOfPendingOnes() {
        try (BufferedSessionTouchDispatcher dispatcher = dispatcher(2, 10)) {
            UUID a = UUID.randomUUID();
            UUID b = UUID.randomUUID();
            dispatcher.touch(a, T0);
            dispatcher.touch(b, T0);
            for (int i = 0; i < 3; i++) {
                dispatcher.touch(UUID.randomUUID(), T0); // beyond capacity: dropped, never throws or blocks
            }
            dispatcher.touch(a, T0.plusSeconds(5)); // already pending: updated even when full
            assertEquals(2, dispatcher.pendingCount());
            assertEquals(3, dispatcher.droppedTotal());
            dispatcher.flushNow();
            Map<UUID, Instant> written = writtenBatches().get(0);
            assertEquals(Map.of(a, T0.plusSeconds(5), b, T0), written);
        }
    }

    @Test
    void aFailingStoreLosesOnlyTheFailedBatchStopsTheFlushAndRecoversWithOriginalInstants() {
        try (BufferedSessionTouchDispatcher dispatcher = dispatcher(100, 2)) {
            doThrow(new SessionStoreUnavailableException("synthetic", null)).doReturn(0).when(store).touchAll(anyMap());
            List<UUID> ids = new ArrayList<>();
            for (int i = 0; i < 5; i++) {
                UUID id = UUID.randomUUID();
                ids.add(id);
                dispatcher.touch(id, T0.plusSeconds(i));
            }
            dispatcher.flushNow(); // first batch (2 sessions) fails and is discarded; the flush stops: no retry storm
            verify(store, times(1)).touchAll(anyMap());
            assertEquals(3, dispatcher.pendingCount(), "the rest waits for the next interval, bounded by capacity");
            dispatcher.flushNow(); // store recovered
            verify(store, times(3)).touchAll(anyMap());
            assertEquals(0, dispatcher.pendingCount());
            Map<UUID, Instant> recovered = new HashMap<>();
            writtenBatches().stream().skip(1).forEach(recovered::putAll);
            assertEquals(3, recovered.size());
            recovered.forEach((id, at) -> assertEquals(T0.plusSeconds(ids.indexOf(id)), at, "original activity instant, never the flush time"));
        }
    }

    @Test
    void afterCloseTouchStillNeverBlocksOrThrowsAndPendingActivityIsSimplyLost() {
        BufferedSessionTouchDispatcher dispatcher = dispatcher(10, 5);
        dispatcher.touch(UUID.randomUUID(), T0);
        dispatcher.close();
        dispatcher.touch(UUID.randomUUID(), T0); // still non-blocking after close; pending is simply lost on shutdown
        assertEquals(2, dispatcher.pendingCount());
    }
}

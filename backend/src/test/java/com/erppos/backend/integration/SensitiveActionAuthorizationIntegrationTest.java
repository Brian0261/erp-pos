package com.erppos.backend.integration;

import com.erppos.backend.erp.security.application.port.SensitiveRequest;
import com.erppos.backend.erp.security.application.sensitive.*;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import com.erppos.backend.erp.security.infrastructure.session.JdbcSensitiveActionStore;
import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SensitiveActionAuthorizationIntegrationTest extends AbstractSessionIntegrationTest {
    @Autowired SensitiveActionVerifier verifier;
    @MockitoBean SensitiveRequest request;
    @MockitoSpyBean JdbcSensitiveActionStore events;
    @MockitoSpyBean MixedPasswordEncoder passwords;
    UUID user;
    Actor actor;

    @BeforeEach void actor() {
        user = newUser(true);
        jdbc.update("insert into user_roles select ?,id from roles where name='ADMIN'", user);
        UUID sid = liveSession(user, userVersion(user));
        actor = new Actor(user, sid, jdbc.queryForObject("select binding_id from auth_sessions where id=?",UUID.class,sid),
                userVersion(user), true);
        when(request.actor()).thenReturn(actor);
        when(request.source()).thenReturn("synthetic-" + user);
        when(request.traceId()).thenReturn(UUID.randomUUID());
    }

    SensitiveAction intent() {
        return new SensitiveAction(UUID.randomUUID(),Operation.PRODUCT_DELETED,"42");
    }

    private final Function<SensitiveActionVerifier.Check, Effect<Long>> change = c -> {
        c.beforeWrite();
        jdbc.update("update users set username=concat('updated-',id) where id=?",user);
        return new Effect<>(42L,1,null,null,null,null,42L);
    };

    private void unchanged() {
        assertEquals("s1c-" + user, jdbc.queryForObject("select username from users where id=?",String.class,user));
        assertEquals(0, jdbc.queryForObject("select count(*) from sensitive_action_events where actor_user_id=?",Integer.class,user));
    }

    @Test void oneDurableTransitionWithActorOperationAndTargetBoundReceipt() {
        var action = intent();
        assertEquals(42L, verifier.execute(action, "synthetic-" + user, change));
        var receipt = verifier.receipt(action.id(), action.operation(), Receipt.hex(action.digest()));
        assertEquals(42L, receipt.productId());
        assertEquals(409, assertThrows(SensitiveFailure.class, () -> verifier.receipt(action.id(),
                Operation.BILLING_PROFILE_CREATED, Receipt.hex(action.digest()))).status());
        assertEquals(409, assertThrows(SensitiveFailure.class, () -> verifier.receipt(action.id(),
                action.operation(), "wrong")).status());
        for (var duplicate : Set.of(action, new SensitiveAction(action.id(),action.operation(),"43"))) {
            assertEquals(409, assertThrows(SensitiveFailure.class, () ->
                    verifier.execute(duplicate, "synthetic-" + user, c -> { throw new AssertionError(); })).status());
        }
        assertEquals(1, jdbc.queryForObject("select count(*) from sensitive_action_events where actor_user_id=?",Integer.class,user));
        jdbc.update("update sensitive_action_events set occurred_at=now()-interval '400 days' where actor_user_id=?",user);
        events.cleanup();
        assertEquals(404, assertThrows(SensitiveFailure.class, () -> verifier.receipt(action.id(),
                action.operation(), Receipt.hex(action.digest()))).status());
    }

    @Test void failureAfterAuditInsertRollsBackBothAndKeepsThrottle() {
        doAnswer(call -> {
            call.callRealMethod();
            throw new org.springframework.dao.DataAccessResourceFailureException("synthetic audit failure");
        }).when(org.springframework.test.util.AopTestUtils.<JdbcSensitiveActionStore>getUltimateTargetObject(events)).record(any(),any(),any(),any());
        var ex = assertThrows(SensitiveFailure.class, () -> verifier.execute(intent(),"synthetic-" + user,change));
        assertEquals(503,ex.status());
        assertFalse(ex.unknown());
        unchanged();
        assertTrue(jdbc.queryForObject("select count(*) from auth_login_throttle where scope in (4,5,6) and attempts>0",
                Integer.class) >= 3);
    }

    @Test void neitherRejectionsNorNoOpsCanCommitChanges() {
        var action = intent();
        for (int i=0;i<5;i++) {
            String invalid = i == 0 ? "á".repeat(37) : "invalid";
            assertEquals(422, assertThrows(SensitiveFailure.class, () ->
                    verifier.execute(action,invalid,change)).status());
        }
        var ex = assertThrows(SensitiveFailure.class, () -> verifier.execute(action,"synthetic-" + user,change));
        assertEquals(429,ex.status());
        assertTrue(ex.retryAfter()>0);
        unchanged();
    }

    @Test void rollbackOnNoTransitionAndExpiredVerification() {
        verifier.execute(intent(),"synthetic-" + user,c -> {
            change.apply(c);
            return new Effect<>(false,0);
        });
        unchanged();
        assertEquals(409,assertThrows(SensitiveFailure.class, () -> verifier.execute(intent(),"synthetic-" + user,c -> {
            var result = change.apply(c);
            clock.advance(java.time.Duration.ofSeconds(31));
            return result;
        })).status());
        unchanged();
    }

    @Test void concurrentRoleRemovalAfterBcrypt() { race("delete from user_roles where user_id=?",403); }
    @Test void concurrentPasswordChangeAfterBcrypt() { race("update users set password_hash='invalid' where id=?",401); }
    @Test void concurrentRevocationAfterBcrypt() { race("update auth_sessions set revoked_at=now() where user_id=?",401); }

    private void race(String sql,int status) {
        doAnswer(call -> {
            assertFalse(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive());
            assertTrue((boolean)call.callRealMethod());
            try (var connection=rawConnection(); var writer=connection.prepareStatement(sql)) {
                writer.setObject(1,user);
                assertTrue(writer.executeUpdate()>0);
                connection.commit();
            }
            return true;
        }).when(passwords).matches(any(),any());
        assertEquals(status,assertThrows(SensitiveFailure.class,
                () -> verifier.execute(intent(),"synthetic-" + user,change)).status());
        unchanged();
    }
}

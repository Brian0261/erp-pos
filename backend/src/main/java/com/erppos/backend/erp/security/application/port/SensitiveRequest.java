package com.erppos.backend.erp.security.application.port;

import java.util.UUID;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.Actor;

public interface SensitiveRequest {
    Actor actor();
    String source();
    UUID traceId();
    AuthSessionStore.PresentedCredential presentedCredential();
}

package com.erppos.backend.erp.billing.adapter.rest;

import com.erppos.backend.erp.billing.application.usecase.CompanyBillingProfileUseCase.Expected;
import com.erppos.backend.erp.billing.domain.model.*;
import java.util.List;
import java.util.regex.Pattern;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

final class BillingProfileEtag {
    private static final Pattern TAG = Pattern.compile("\"billing-profile-(LOCAL|BETA|PROD)-([1-9][0-9]*)-v([0-9]+)\"");
    private BillingProfileEtag() {}

    static String from(CompanyBillingProfile p) {
        return "\"billing-profile-" + p.environment() + "-" + p.id() + "-v" + p.version() + "\"";
    }

    static String single(List<String> headers) {
        if (headers == null || headers.isEmpty()) throw reject(428, "PROFILE_PRECONDITION_REQUIRED");
        if (headers.size()!=1) throw reject(400, "INVALID_PROFILE_PRECONDITION");
        return headers.get(0);
    }

    static Expected parse(List<String> headers, BillingEnvironment env) {
        var m = TAG.matcher(single(headers));
        if (!m.matches()) throw reject(400,"INVALID_PROFILE_PRECONDITION");
        if (!env.name().equals(m.group(1))) throw reject(412,"PROFILE_CHANGED");
        try {
            return new Expected(Long.parseLong(m.group(2)),Long.parseLong(m.group(3)));
        } catch (NumberFormatException ex) {
            throw reject(400,"INVALID_PROFILE_PRECONDITION");
        }
    }
}

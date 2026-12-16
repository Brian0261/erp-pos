package com.erppos.backend.erp.security.application.sensitive;

/** Only closed, non-sensitive reasons may cross this boundary. */
public final class SensitiveFailure extends RuntimeException {
    private final int status;
    private final long retryAfter;
    private final boolean unknown;

    private SensitiveFailure(int status, String code, long retryAfter, boolean unknown) {
        super(code);
        this.status = status;
        this.retryAfter = retryAfter;
        this.unknown = unknown;
    }

    public static SensitiveFailure reject(int status, String code) {
        return new SensitiveFailure(status, code, 0, false);
    }
    public static SensitiveFailure throttled(long seconds) {
        return new SensitiveFailure(429, "SENSITIVE_VERIFICATION_THROTTLED", seconds, false);
    }
    public static SensitiveFailure sessionQuota(long seconds) {
        return new SensitiveFailure(429, "SESSION_QUOTA_EXCEEDED", Math.max(1, seconds), false);
    }
    public static SensitiveFailure unavailable(boolean unknown) {
        return new SensitiveFailure(503, unknown ? "SENSITIVE_RESULT_UNKNOWN" :
                "SENSITIVE_VERIFICATION_UNAVAILABLE", 0, unknown);
    }
    public int status() { return status; }
    public long retryAfter() { return retryAfter; }
    public boolean unknown() { return unknown; }
}

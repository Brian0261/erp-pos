package com.erppos.backend.erp.security.infrastructure.config;

import java.net.URI;
import java.net.URISyntaxException;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.stereotype.Component;

/**
 * Configuracion de autenticacion validada (fail-fast al construirse). Los mensajes de error nunca contienen valores
 * de configuracion ni de secretos. Ninguna propiedad critica tiene valor por defecto.
 */
@Component
public class AuthSecuritySettings {

    public enum Profile { LOCAL, QA, PREPROD, PRODUCTION;
        public boolean isProductive() { return this == PREPROD || this == PRODUCTION; }
    }

    public enum AddressMode { DIRECT, TRUSTED_PROXY }

    private static final Pattern ENVIRONMENT = Pattern.compile("^[a-z0-9]{2,8}$");
    private static final Pattern IPV4 = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");
    private static final int MIN_KEY_BYTES = 32;

    private final Profile profile;
    private final String environment;
    private final String publicOrigin;
    private final String cookieName;
    private final SecretKey throttleKey;
    private final AddressMode addressMode;
    private final List<String> trustedProxies;
    public record SensitiveLimits(Duration window, int account, int accountSource, int source) {}
    private final SensitiveLimits sensitive;
    public SensitiveLimits sensitive() { return sensitive; }
    private final Duration window;
    private final int accountSourceLimit;
    private final int accountLimit;
    private final int sourceLimit;
    private final int permits;
    private final int maxWaiting;
    private final Duration permitWait;

    public AuthSecuritySettings(AuthSecurityProperties p) {
        this.profile = parseProfile(p.getDeploymentProfile());
        this.environment = require(p.getEnvironment() != null && ENVIRONMENT.matcher(p.getEnvironment()).matches(),
                "app.security.auth.environment must match [a-z0-9]{2,8}") ? p.getEnvironment() : null;
        this.publicOrigin = validateOrigin(p.getPublicOrigin(), profile);
        this.cookieName = "__Host-inktoy-" + environment + "-session";
        this.throttleKey = validateKey(p.getThrottleKey());
        this.addressMode = parseMode(p.getClientAddress().getMode());
        this.trustedProxies = List.copyOf(p.getClientAddress().getTrustedProxies());
        AuthSecurityProperties.Throttle t = p.getThrottle();
        require(t.getWindow() != null && t.getWindow().compareTo(Duration.ofMinutes(1)) >= 0
                && t.getWindow().compareTo(Duration.ofHours(24)) <= 0, "throttle window must be between 1 minute and 24 hours");
        require(between(t.getAccountSourceLimit(), 1, 10_000) && between(t.getAccountLimit(), 1, 10_000)
                && between(t.getSourceLimit(), 1, 100_000), "throttle limits out of range");
        require(t.getAccountSourceLimit() <= t.getAccountLimit(),
                "throttle account+source limit must not exceed the account limit");
        require(between(t.getPermits(), 1, 64) && between(t.getMaxWaiting(), 0, 256), "login permit capacity out of range");
        require(t.getPermitWait() != null && !t.getPermitWait().isNegative()
                && t.getPermitWait().compareTo(Duration.ofSeconds(5)) <= 0, "login permit wait must be between 0 and 5 seconds");
        var s = p.getSensitive();
        require(s.getWindow() != null && s.getWindow().compareTo(Duration.ofMinutes(1)) >= 0
                && s.getWindow().compareTo(Duration.ofHours(24)) <= 0
                && between(s.getAccountLimit(), 1, 10_000)
                && between(s.getAccountSourceLimit(), 1, s.getAccountLimit())
                && between(s.getSourceLimit(), 1, 100_000), "invalid sensitive throttle limits");
        sensitive = new SensitiveLimits(s.getWindow(), s.getAccountLimit(), s.getAccountSourceLimit(), s.getSourceLimit());
        this.window = t.getWindow();
        this.accountSourceLimit = t.getAccountSourceLimit();
        this.accountLimit = t.getAccountLimit();
        this.sourceLimit = t.getSourceLimit();
        this.permits = t.getPermits();
        this.maxWaiting = t.getMaxWaiting();
        this.permitWait = t.getPermitWait();
        if (profile.isProductive()) {
            require(addressMode == AddressMode.TRUSTED_PROXY,
                    "productive profiles require client-address.mode=trusted-proxy (origin limits cannot be silently disabled)");
        }
        if (addressMode == AddressMode.TRUSTED_PROXY) {
            require(!trustedProxies.isEmpty(), "trusted-proxy mode requires explicit trusted-proxies (IP or CIDR)");
            trustedProxies.forEach(CidrBlock::parse);
        }
    }

    private static Profile parseProfile(String value) {
        require(value != null && !value.isBlank(), "app.security.auth.deployment-profile is required (local|qa|preprod|production)");
        try {
            return Profile.valueOf(value.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException ex) {
            throw new IllegalStateException(invalid("app.security.auth.deployment-profile must be local, qa, preprod or production"));
        }
    }

    private static AddressMode parseMode(String value) {
        if ("direct".equalsIgnoreCase(value)) {
            return AddressMode.DIRECT;
        }
        if ("trusted-proxy".equalsIgnoreCase(value)) {
            return AddressMode.TRUSTED_PROXY;
        }
        throw new IllegalStateException(invalid("app.security.auth.client-address.mode must be direct or trusted-proxy"));
    }

    /** Un unico origen exacto: sin ruta, consulta, fragmento ni credenciales; sin IP literal; https salvo *.localhost. */
    static String validateOrigin(String value, Profile profile) {
        require(value != null && !value.isBlank() && !value.contains(","),
                "app.security.auth.public-origin must be exactly one origin");
        try {
            URI uri = new URI(value.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            require(scheme != null && host != null && ("http".equals(scheme) || "https".equals(scheme)),
                    "public origin must be an http(s) origin");
            require(uri.getUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null
                    && (uri.getRawPath() == null || uri.getRawPath().isEmpty()), "public origin must not include path, query or credentials");
            String lower = host.toLowerCase(Locale.ROOT);
            require(!IPV4.matcher(lower).matches() && !lower.contains(":") && !lower.startsWith("["),
                    "public origin must use a dedicated host name, never an IP literal");
            require(!"localhost".equals(lower), "public origin must use a dedicated host such as erp.localhost");
            boolean localhostName = lower.endsWith(".localhost");
            require("https".equals(scheme) || localhostName, "public origin must be https (http only for *.localhost)");
            require(!profile.isProductive() || "https".equals(scheme), "productive profiles require an https public origin");
            int port = uri.getPort();
            return scheme + "://" + lower + (port == -1 ? "" : ":" + port);
        } catch (URISyntaxException ex) {
            throw new IllegalStateException(invalid("public origin is not a valid origin"));
        }
    }

    private static SecretKey validateKey(String value) {
        require(value != null && !value.isBlank(), "AUTH_THROTTLE_KEY (app.security.auth.throttle-key) is required");
        byte[] bytes;
        try {
            String v = value.trim();
            bytes = (v.contains("-") || v.contains("_") ? Base64.getUrlDecoder() : Base64.getDecoder()).decode(v);
        } catch (IllegalArgumentException ex) {
            throw new IllegalStateException(invalid("AUTH_THROTTLE_KEY must be base64 or base64url encoded random bytes"));
        }
        require(bytes.length >= MIN_KEY_BYTES, "AUTH_THROTTLE_KEY must contain at least 32 random bytes (256 bits)");
        boolean allSame = true;
        for (byte b : bytes) {
            allSame &= b == bytes[0];
        }
        require(!allSame, "AUTH_THROTTLE_KEY must not be a repeated byte");
        return new SecretKeySpec(bytes, "HmacSHA256");
    }

    private static boolean between(int value, int min, int max) {
        return value >= min && value <= max;
    }

    private static boolean require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalStateException(invalid(message));
        }
        return true;
    }

    private static String invalid(String message) {
        return "Invalid authentication configuration: " + message;
    }

    public Profile profile() { return profile; }
    public String environment() { return environment; }
    public String publicOrigin() { return publicOrigin; }
    public String cookieName() { return cookieName; }
    public SecretKey throttleKey() { return throttleKey; }
    public AddressMode addressMode() { return addressMode; }
    public List<String> trustedProxies() { return trustedProxies; }
    public Duration window() { return window; }
    public int accountSourceLimit() { return accountSourceLimit; }
    public int accountLimit() { return accountLimit; }
    public int sourceLimit() { return sourceLimit; }
    public int permits() { return permits; }
    public int maxWaiting() { return maxWaiting; }
    public Duration permitWait() { return permitWait; }


    @Override
    public String toString() {
        return "AuthSecuritySettings[redacted]";
    }
}

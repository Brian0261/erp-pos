package com.erppos.backend.erp.security.application.password;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Set;

public final class PasswordPolicy {
    public static final int MAX_VERIFICATION_UNITS = 1024;
    public static final int MIN_CODE_POINTS = 15;
    public static final int MAX_CODE_POINTS = 128;
    private static final int BLOCKLIST_COUNT = 3000;
    private static final Set<String> BUSINESS_WORDS = Set.of(
            "inktoyerppos12345", "papeleriainktoy123", "papeleria12345678", "administrador123");
    private final Set<String> fingerprints;

    public enum Rejection {
        INVALID_INPUT, LENGTH, BLOCKED
    }

    public static final class Rejected extends RuntimeException {
        private final Rejection reason;

        public Rejected(Rejection reason) {
            super(reason.name());
            this.reason = reason;
        }

        public Rejection reason() {
            return reason;
        }
    }

    public PasswordPolicy() {
        try (InputStream source = PasswordPolicy.class.getResourceAsStream("/security/password-blocklist.sha256")) {
            if (source == null) throw new IllegalStateException("Password blocklist missing");
            Set<String> entries = new HashSet<>();
            for (String line : new String(source.readAllBytes(), StandardCharsets.US_ASCII).lines().toList()) {
                if (!line.matches("[0-9a-f]{64}") || !entries.add(line)) {
                    throw new IllegalStateException("Invalid password blocklist");
                }
            }
            if (entries.size() != BLOCKLIST_COUNT) throw new IllegalStateException("Incomplete password blocklist");
            this.fingerprints = Set.copyOf(entries);
        } catch (IOException ex) {
            throw new IllegalStateException("Cannot read password blocklist", ex);
        }
    }

    public static boolean validVerificationInput(CharSequence password) {
        if (password == null || password.isEmpty() || password.length() > MAX_VERIFICATION_UNITS) return false;
        for (int i = 0; i < password.length(); i++) {
            char next = password.charAt(i);
            if (Character.isLowSurrogate(next)) return false;
            if (Character.isHighSurrogate(next)
                    && (++i == password.length() || !Character.isLowSurrogate(password.charAt(i)))) return false;
        }
        return true;
    }

    public void requireNew(String password, String username, String email) {
        if (!validVerificationInput(password)) throw new Rejected(Rejection.INVALID_INPUT);
        int length = password.codePointCount(0, password.length());
        if (length < MIN_CODE_POINTS || length > MAX_CODE_POINTS) throw new Rejected(Rejection.LENGTH);
        String folded = password.toLowerCase(Locale.ROOT);
        if (fingerprints.contains(fingerprint(password)) || fingerprints.contains(fingerprint(folded))
                || BUSINESS_WORDS.contains(folded) || expected(folded, username) || expected(folded, email)) {
            throw new Rejected(Rejection.BLOCKED);
        }
    }

    private static boolean expected(String password, String identifier) {
        if (identifier == null || identifier.isEmpty()) return false;
        String normalized = identifier.toLowerCase(Locale.ROOT);
        return password.equals(normalized) || password.equals(normalized + "123")
                || password.equals(normalized + "123456") || password.equals("inktoy" + normalized);
    }

    private static String fingerprint(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }
}

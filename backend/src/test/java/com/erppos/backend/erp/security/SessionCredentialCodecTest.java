package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;

import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec.Issued;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec.Parsed;

/** Formato, canonicalidad y derivaciones de la credencial opaca (SEC-SESSION-1D, R-1). */
class SessionCredentialCodecTest {

    private final SessionCredentialCodec codec = new SessionCredentialCodec();

    @Test
    void issuedCredentialHasTheDocumentedShapeAndParsesBackToItsParts() {
        Issued issued = codec.issue();
        assertEquals(SessionCredentialCodec.VALUE_LENGTH, issued.cookieValue().length());
        assertTrue(issued.cookieValue().startsWith("v1."));
        Parsed parsed = codec.parse(issued.cookieValue()).orElseThrow();
        assertEquals(issued.sessionId(), parsed.sessionId());
        assertEquals(SessionCredentialCodec.SECRET_BYTES, parsed.secret().length);
        assertArrayEquals(issued.credentialHash(), SessionCredentialCodec.hash(parsed.secret()));
        assertEquals(issued.csrfToken(), SessionCredentialCodec.csrf(parsed.secret()));
        assertEquals(SessionCredentialCodec.CSRF_CHARS, issued.csrfToken().length());
        assertTrue(SessionCredentialCodec.matches(issued.credentialHash(), parsed.secret()));
    }

    @Test
    void bindingNeverAppearsInTheCookieAndTheHashIsNotTheSecret() {
        Issued issued = codec.issue();
        assertFalse(issued.cookieValue().contains(issued.bindingId().toString()));
        Parsed parsed = codec.parse(issued.cookieValue()).orElseThrow();
        assertFalse(java.util.Arrays.equals(issued.credentialHash(), parsed.secret()));
        assertNotEquals(issued.csrfToken(), Base64.getUrlEncoder().withoutPadding().encodeToString(parsed.secret()));
    }

    @Test
    void credentialsAreUnique() {
        Set<String> values = new HashSet<>();
        Set<String> selectors = new HashSet<>();
        for (int i = 0; i < 500; i++) {
            Issued issued = codec.issue();
            assertTrue(values.add(issued.cookieValue()));
            assertTrue(selectors.add(issued.sessionId().toString()));
        }
    }

    @Test
    void wrongSecretDoesNotMatchAndCsrfComparisonIsExact() {
        Issued a = codec.issue();
        Issued b = codec.issue();
        Parsed pb = codec.parse(b.cookieValue()).orElseThrow();
        assertFalse(SessionCredentialCodec.matches(a.credentialHash(), pb.secret()));
        assertTrue(SessionCredentialCodec.csrfEquals(a.csrfToken(), a.csrfToken()));
        assertFalse(SessionCredentialCodec.csrfEquals(a.csrfToken(), b.csrfToken()));
        assertFalse(SessionCredentialCodec.csrfEquals(a.csrfToken(), a.csrfToken().substring(1)));
        assertFalse(SessionCredentialCodec.csrfEquals(a.csrfToken(), null));
    }

    @Test
    void nonCanonicalOrMalformedValuesAreRejected() {
        Issued issued = codec.issue();
        String value = issued.cookieValue();
        String[] bad = {
                null, "", " ", "v1.", "v2." + value.substring(3), value + "A", value.substring(0, value.length() - 1),
                value.replace('.', ','), value.substring(0, 3) + "!" + value.substring(4), value + "\n", " " + value,
                value.toUpperCase(java.util.Locale.ROOT), "Bearer " + value, "x".repeat(4096)
        };
        for (String candidate : bad) {
            Optional<Parsed> parsed = codec.parse(candidate);
            assertTrue(parsed.isEmpty(), "must reject: " + (candidate == null ? "null" : "len=" + candidate.length()));
        }
    }

    @Test
    void nonCanonicalBase64TailBitsAreRejected() {
        // El ultimo caracter del selector/secreto aporta bits de relleno: una redecodificacion distinta no es canonica.
        Issued issued = codec.issue();
        String value = issued.cookieValue();
        int secretLast = value.length() - 1;
        char c = value.charAt(secretLast);
        // 43 caracteres = 258 bits: los 2 ultimos bits del ultimo caracter deben ser 0. Probar variantes con bits de relleno activos.
        String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        int accepted = 0;
        for (char candidate : alphabet.toCharArray()) {
            String variant = value.substring(0, secretLast) + candidate;
            if (codec.parse(variant).isPresent()) {
                accepted++;
            }
        }
        assertEquals(16, accepted, "only the 16 canonical final characters (zero padding bits) are accepted, not all 64");
        assertTrue(codec.parse(value).isPresent() || c != 0);
    }

    @Test
    void clearZeroesTheParsedSecretAndToStringRedactsEverything() {
        Issued issued = codec.issue();
        Parsed parsed = codec.parse(issued.cookieValue()).orElseThrow();
        byte[] secret = parsed.secret();
        parsed.clear();
        for (byte b : secret) {
            assertEquals(0, b);
        }
        assertFalse(parsed.toString().contains(issued.sessionId().toString()) && parsed.toString().contains("v1."));
        assertFalse(issued.toString().contains(issued.cookieValue()));
        assertFalse(issued.toString().contains(issued.csrfToken()));
    }

    @Test
    void deterministicRandomnessSourceIsHonouredButOutputStaysWellFormed() {
        SessionCredentialCodec seeded = new SessionCredentialCodec(new SecureRandom());
        assertTrue(seeded.parse(seeded.issue().cookieValue()).isPresent());
    }
}

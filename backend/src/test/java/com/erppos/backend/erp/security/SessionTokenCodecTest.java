package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import javax.crypto.SecretKey;

import org.junit.jupiter.api.Test;

import com.erppos.backend.erp.security.infrastructure.jwt.InvalidSessionTokenException;
import com.erppos.backend.erp.security.infrastructure.jwt.InvalidSessionTokenException.Reason;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtProperties;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;
import com.erppos.backend.erp.security.infrastructure.jwt.SessionTokenClaims;

import io.jsonwebtoken.JwtBuilder;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;

/** Perfil JWT (HS256, typ, iss, aud, sub/sid UUID, iat/exp): positivos y negativos con claves y tokens SINTETICOS. */
class SessionTokenCodecTest {

    private static final String SECRET = "synthetic-codec-key-" + UUID.randomUUID() + "-" + UUID.randomUUID(); // > 64 bytes
    private static final Instant NOW = Instant.parse("2030-06-01T12:00:00Z");
    private static final Duration MAX = Duration.ofMinutes(60);
    private static final String TYP = "inktoy-session+jwt";
    private static final String ISS = "inktoy-erp";
    private static final String AUD = "inktoy-erp-api";

    private final AtomicReference<Instant> now = new AtomicReference<>(NOW);
    private final Clock clock = new Clock() {
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now.get(); }
    };
    private final UUID user = UUID.randomUUID();
    private final UUID session = UUID.randomUUID();
    private final SecretKey key = Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8));

    private JwtTokenService service() {
        JwtProperties properties = new JwtProperties();
        properties.setSecret(SECRET);
        properties.setExpirationMs(MAX.toMillis());
        return new JwtTokenService(properties, clock);
    }

    private JwtBuilder valid() {
        return Jwts.builder().header().type(TYP).and().issuer(ISS).audience().single(AUD).subject(user.toString())
                .claim("sid", session.toString()).issuedAt(Date.from(NOW)).expiration(Date.from(NOW.plus(MAX)));
    }

    private void rejects(String token, Reason reason) {
        InvalidSessionTokenException error = assertThrows(InvalidSessionTokenException.class, () -> service().parse(token));
        assertEquals(reason, error.getReason());
        if (token != null) {
            org.junit.jupiter.api.Assertions.assertFalse(error.getMessage().contains(token), "the credential is never echoed");
        }
    }

    @Test
    void roundTripAndExactClaims() {
        String token = service().issue(user, session, NOW, NOW.plus(MAX));
        SessionTokenClaims claims = service().parse(token);
        assertEquals(user, claims.userId());
        assertEquals(session, claims.sessionId());
        assertEquals(NOW, claims.issuedAt());
        assertEquals(NOW.plus(MAX), claims.expiresAt());
        String[] parts = token.split("\\.");
        String header = new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8);
        String payload = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
        org.junit.jupiter.api.Assertions.assertTrue(header.contains("\"alg\":\"HS256\"") && header.contains("\"typ\":\"" + TYP + "\""), header);
        for (String forbidden : new String[]{"\"roles\"", "\"jti\"", "\"nbf\"", "\"kid\"", "\"username\"", "\"email\""}) {
            org.junit.jupiter.api.Assertions.assertFalse((header + payload).contains(forbidden), forbidden);
        }
    }

    @Test
    void signatureAndKeyNegatives() {
        String token = valid().signWith(key, Jwts.SIG.HS256).compact();
        service().parse(token);
        String[] parts = token.split("\\.");
        rejects(parts[0] + "." + parts[1] + "." + parts[2].substring(0, parts[2].length() - 2) + "AA", Reason.SIGNATURE);
        String forgedPayload = Base64.getUrlEncoder().withoutPadding().encodeToString(
                new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8).replace(session.toString(), UUID.randomUUID().toString()).getBytes(StandardCharsets.UTF_8));
        rejects(parts[0] + "." + forgedPayload + "." + parts[2], Reason.SIGNATURE);
        SecretKey otherEnvironment = Keys.hmacShaKeyFor(("another-environment-" + UUID.randomUUID() + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8));
        rejects(valid().signWith(otherEnvironment, Jwts.SIG.HS256).compact(), Reason.SIGNATURE);
    }

    @Test
    void algorithmAllowlistRejectsNoneAndOtherHmacVariants() {
        rejects(valid().signWith(key, Jwts.SIG.HS512).compact(), Reason.ALGORITHM);
        rejects(valid().signWith(key, Jwts.SIG.HS384).compact(), Reason.ALGORITHM);
        String enc = Base64.getUrlEncoder().withoutPadding().encodeToString(("{\"alg\":\"none\",\"typ\":\"" + TYP + "\"}").getBytes(StandardCharsets.UTF_8));
        String payload = valid().compact().split("\\.")[1];
        rejects(enc + "." + payload + ".", Reason.MALFORMED);
        rejects(enc + "." + payload, Reason.MALFORMED);
        java.security.KeyPair rsa = Jwts.SIG.RS256.keyPair().build();
        rejects(valid().signWith(rsa.getPrivate(), Jwts.SIG.RS256).compact(), Reason.MALFORMED);
    }

    @Test
    void headerPolicyRejectsAmbiguousTypeAndDynamicKeySources() {
        rejects(Jwts.builder().issuer(ISS).audience().single(AUD).subject(user.toString()).claim("sid", session.toString())
                .issuedAt(Date.from(NOW)).expiration(Date.from(NOW.plus(MAX))).signWith(key, Jwts.SIG.HS256).compact(), Reason.TYPE);
        rejects(valid().header().type("JWT").and().signWith(key, Jwts.SIG.HS256).compact(), Reason.TYPE);
        String payload = new String(Base64.getUrlDecoder().decode(valid().signWith(key, Jwts.SIG.HS256).compact().split("\\.")[1]), StandardCharsets.UTF_8);
        for (String extra : new String[]{"\"kid\":\"k1\"", "\"jku\":\"https://attacker.invalid/keys\"", "\"x5u\":\"https://attacker.invalid/cert\"",
                "\"x5c\":[\"AAAA\"]", "\"jwk\":{\"kty\":\"oct\",\"k\":\"AAAA\"}", "\"cty\":\"JWT\""}) {
            String token = signedRaw("{\"alg\":\"HS256\",\"typ\":\"" + TYP + "\"," + extra + "}", payload);
            Reason reason = assertThrows(InvalidSessionTokenException.class, () -> service().parse(token)).getReason();
            // Estructuras que jjwt ya rechaza al parsear (x5c/jwk mal formados) se reportan como MALFORMED: igualmente rechazadas.
            org.junit.jupiter.api.Assertions.assertTrue(reason == Reason.HEADER || reason == Reason.MALFORMED, extra + " -> " + reason);
            if (extra.startsWith("\"kid") || extra.startsWith("\"jku") || extra.startsWith("\"x5u")) {
                assertEquals(Reason.HEADER, reason, extra);
            }
        }
        service().parse(signedRaw("{\"alg\":\"HS256\",\"typ\":\"" + TYP + "\"}", payload)); // control: la misma construccion manual es valida
    }

    /** Token firmado con la clave de prueba y una cabecera arbitraria (para cabeceras que el builder no permite). */
    private String signedRaw(String headerJson, String payloadJson) {
        try {
            String signingInput = Base64.getUrlEncoder().withoutPadding().encodeToString(headerJson.getBytes(StandardCharsets.UTF_8)) + "."
                    + Base64.getUrlEncoder().withoutPadding().encodeToString(payloadJson.getBytes(StandardCharsets.UTF_8));
            javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return signingInput + "." + Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal(signingInput.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        }
    }

    @Test
    void issuerAudienceAndClaimSetAreExact() {
        rejects(valid().issuer("other-issuer").signWith(key, Jwts.SIG.HS256).compact(), Reason.ISSUER);
        rejects(valid().audience().single("other-audience").signWith(key, Jwts.SIG.HS256).compact(), Reason.AUDIENCE);
        rejects(valid().audience().add(AUD).add("second-audience").and().signWith(key, Jwts.SIG.HS256).compact(), Reason.AUDIENCE);
        rejects(valid().claim("roles", java.util.List.of("ADMIN")).signWith(key, Jwts.SIG.HS256).compact(), Reason.CLAIMS);
        rejects(valid().id("jti-1").signWith(key, Jwts.SIG.HS256).compact(), Reason.CLAIMS);
        rejects(valid().notBefore(Date.from(NOW)).signWith(key, Jwts.SIG.HS256).compact(), Reason.CLAIMS);
        rejects(valid().claim("sid", null).signWith(key, Jwts.SIG.HS256).compact(), Reason.CLAIMS);
        rejects(valid().claim("extra", "x").signWith(key, Jwts.SIG.HS256).compact(), Reason.CLAIMS);
    }

    @Test
    void subjectAndSessionMustBeCanonicalUuids() {
        rejects(valid().subject("synthetic-username").signWith(key, Jwts.SIG.HS256).compact(), Reason.SUBJECT); // formato legacy
        rejects(valid().subject(user.toString().toUpperCase()).signWith(key, Jwts.SIG.HS256).compact(), Reason.SUBJECT);
        rejects(valid().subject("1-1-1-1-1").signWith(key, Jwts.SIG.HS256).compact(), Reason.SUBJECT);
        rejects(valid().claim("sid", 12345).signWith(key, Jwts.SIG.HS256).compact(), Reason.SESSION_ID);
        rejects(valid().claim("sid", session.toString().toUpperCase()).signWith(key, Jwts.SIG.HS256).compact(), Reason.SESSION_ID);
        rejects(valid().claim("sid", "not-a-uuid").signWith(key, Jwts.SIG.HS256).compact(), Reason.SESSION_ID);
    }

    @Test
    void legacyCredentialWithoutSessionIsRejected() {
        String legacy = Jwts.builder().subject("synthetic-user").claim("roles", java.util.List.of("ADMIN"))
                .issuedAt(Date.from(NOW)).expiration(Date.from(NOW.plus(MAX))).signWith(key, Jwts.SIG.HS256).compact();
        rejects(legacy, Reason.TYPE);
    }

    @Test
    void temporalClaimsAreStrict() {
        JwtBuilder noIat = Jwts.builder().header().type(TYP).and().issuer(ISS).audience().single(AUD).subject(user.toString())
                .claim("sid", session.toString()).expiration(Date.from(NOW.plus(MAX)));
        rejects(noIat.signWith(key, Jwts.SIG.HS256).compact(), Reason.CLAIMS);
        rejects(valid().issuedAt(Date.from(NOW.plus(MAX))).signWith(key, Jwts.SIG.HS256).compact(), Reason.ISSUED_AT); // iat == exp
        rejects(valid().issuedAt(Date.from(NOW.plusSeconds(6))).expiration(Date.from(NOW.plusSeconds(6).plus(MAX))).signWith(key, Jwts.SIG.HS256).compact(), Reason.ISSUED_AT); // futuro
        service().parse(valid().issuedAt(Date.from(NOW.plusSeconds(5))).expiration(Date.from(NOW.plusSeconds(5).plus(MAX))).signWith(key, Jwts.SIG.HS256).compact());
        rejects(valid().expiration(Date.from(NOW.plus(MAX).plusSeconds(1))).signWith(key, Jwts.SIG.HS256).compact(), Reason.ISSUED_AT); // duracion > maximo
        String token = service().issue(user, session, NOW, NOW.plus(MAX));
        now.set(NOW.plus(MAX).minusMillis(1));
        service().parse(token);
        now.set(NOW.plus(MAX)); // limite exacto: ya no es valida
        rejects(token, Reason.EXPIRED);
        now.set(NOW.plus(MAX).plusMillis(1));
        rejects(token, Reason.EXPIRED);
    }

    @Test
    void sizeAndFormatLimits() {
        rejects(null, Reason.MALFORMED);
        rejects("  ", Reason.MALFORMED);
        rejects("a".repeat(1025), Reason.TOO_LONG);
        rejects("not.a.jwt", Reason.MALFORMED);
        rejects("Bearer " + service().issue(user, session, NOW, NOW.plus(MAX)), Reason.MALFORMED);
        rejects(service().issue(user, session, NOW, NOW.plus(MAX)) + " ", Reason.MALFORMED);
    }
}

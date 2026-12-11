package com.erppos.backend.erp.security.infrastructure.jwt;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.stereotype.Service;

import com.erppos.backend.erp.security.infrastructure.jwt.InvalidSessionTokenException.Reason;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jws;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;

/**
 * Codec del perfil JWT de sesion (RFC 7519 / RFC 8725): HS256 exclusivamente, {@code typ}, {@code iss}, {@code aud}
 * exactos, {@code sub} = UUID estable del usuario, {@code sid} = id de sesion, {@code iat} y {@code exp}
 * obligatorios. Sin {@code roles}, {@code jti}, {@code nbf} ni {@code kid}; cabeceras y claims fuera de la lista
 * permitida se rechazan (incluidos jwk, jku, x5u, x5c). La clave es estatica: nunca se toma del token.
 * La validacion criptografica se hace una sola vez por peticion. El token NO es un secreto reutilizable fuera del
 * bearer: {@code sid} es solo una clave de busqueda dentro de un token protegido por MAC.
 */
@Service
public class JwtTokenService {

    public static final String TOKEN_TYPE = "inktoy-session+jwt";
    public static final String ALGORITHM = "HS256";
    public static final int MAX_TOKEN_LENGTH = 1024;
    /** Tolerancia unica para iat en el futuro (desfase de reloj entre instancias); exp es estricto (0). */
    static final Duration IAT_FUTURE_TOLERANCE = Duration.ofSeconds(5);

    private static final Pattern CANONICAL_UUID =
            Pattern.compile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
    private static final Set<String> ALLOWED_CLAIMS = Set.of("iss", "aud", "sub", "sid", "iat", "exp");
    private static final Set<String> ALLOWED_HEADERS = Set.of("alg", "typ");

    private final SecretKey key;
    private final String issuer;
    private final String audience;
    private final Duration maxLifetime;
    private final Clock clock;

    public JwtTokenService(JwtProperties properties, Clock clock) {
        JwtSecretValidator.validate(properties.getSecret());
        if (properties.getIssuer() == null || properties.getIssuer().isBlank()
                || properties.getAudience() == null || properties.getAudience().isBlank()) {
            throw new IllegalStateException("app.security.jwt.issuer and app.security.jwt.audience are required");
        }
        this.key = new SecretKeySpec(properties.getSecret().getBytes(StandardCharsets.UTF_8), "HmacSHA256");
        this.issuer = properties.getIssuer();
        this.audience = properties.getAudience();
        this.maxLifetime = Duration.ofMillis(properties.getExpirationMs());
        this.clock = clock;
    }

    /** Firma el token. Se invoca solo DESPUES del commit de la sesion; iat/exp coinciden con created_at/expires_at. */
    public String issue(UUID userId, UUID sessionId, Instant issuedAt, Instant expiresAt) {
        return Jwts.builder()
                .header().type(TOKEN_TYPE).and()
                .issuer(issuer)
                .audience().single(audience)
                .subject(userId.toString())
                .claim("sid", sessionId.toString())
                .issuedAt(Date.from(issuedAt))
                .expiration(Date.from(expiresAt))
                .signWith(key, Jwts.SIG.HS256)
                .compact();
    }

    /** Parseo y validacion criptografica unica; lanza {@link InvalidSessionTokenException} con motivo controlado. */
    public SessionTokenClaims parse(String token) {
        if (token == null || token.isBlank()) {
            throw new InvalidSessionTokenException(Reason.MALFORMED);
        }
        if (token.length() > MAX_TOKEN_LENGTH) {
            throw new InvalidSessionTokenException(Reason.TOO_LONG);
        }
        Instant now = clock.instant();
        try {
            Jws<Claims> jws = Jwts.parser()
                    .verifyWith(key)
                    .clock(() -> Date.from(clock.instant()))
                    .clockSkewSeconds(0)
                    .build()
                    .parseSignedClaims(token);
            return validate(jws, now);
        } catch (InvalidSessionTokenException ex) {
            throw ex;
        } catch (io.jsonwebtoken.security.SignatureException ex) {
            throw new InvalidSessionTokenException(Reason.SIGNATURE, ex);
        } catch (io.jsonwebtoken.ExpiredJwtException ex) {
            throw new InvalidSessionTokenException(Reason.EXPIRED, ex);
        } catch (JwtException | IllegalArgumentException | ClassCastException ex) {
            throw new InvalidSessionTokenException(Reason.MALFORMED, ex);
        }
    }

    private SessionTokenClaims validate(Jws<Claims> jws, Instant now) {
        Map<String, Object> header = jws.getHeader();
        if (!ALGORITHM.equals(jws.getHeader().getAlgorithm())) {
            throw new InvalidSessionTokenException(Reason.ALGORITHM);
        }
        if (!TOKEN_TYPE.equals(jws.getHeader().getType())) {
            throw new InvalidSessionTokenException(Reason.TYPE);
        }
        if (!ALLOWED_HEADERS.containsAll(header.keySet())) {
            // jwk, jku, x5u, x5c, kid, crit, cty, zip... no se usan ni se aceptan.
            throw new InvalidSessionTokenException(Reason.HEADER);
        }
        Claims claims = jws.getPayload();
        if (!ALLOWED_CLAIMS.containsAll(claims.keySet()) || !claims.keySet().containsAll(ALLOWED_CLAIMS)) {
            throw new InvalidSessionTokenException(Reason.CLAIMS);
        }
        if (!issuer.equals(claims.getIssuer())) {
            throw new InvalidSessionTokenException(Reason.ISSUER);
        }
        Set<String> aud = claims.getAudience();
        if (aud == null || aud.size() != 1 || !aud.contains(audience)) {
            throw new InvalidSessionTokenException(Reason.AUDIENCE);
        }
        UUID userId = strictUuid(claims.getSubject(), Reason.SUBJECT);
        Object sid = claims.get("sid");
        UUID sessionId = strictUuid(sid instanceof String text ? text : null, Reason.SESSION_ID);
        Date issued = claims.getIssuedAt();
        Date expires = claims.getExpiration();
        if (issued == null) {
            throw new InvalidSessionTokenException(Reason.ISSUED_AT);
        }
        if (expires == null) {
            throw new InvalidSessionTokenException(Reason.EXPIRATION);
        }
        Instant iat = issued.toInstant();
        Instant exp = expires.toInstant();
        if (!iat.isBefore(exp)
                || Duration.between(iat, exp).compareTo(maxLifetime) > 0
                || iat.isAfter(now.plus(IAT_FUTURE_TOLERANCE))) {
            throw new InvalidSessionTokenException(Reason.ISSUED_AT);
        }
        if (!now.isBefore(exp)) {
            throw new InvalidSessionTokenException(Reason.EXPIRED);
        }
        return new SessionTokenClaims(userId, sessionId, iat, exp);
    }

    private static UUID strictUuid(String value, Reason reason) {
        if (value == null || !CANONICAL_UUID.matcher(value).matches()) {
            throw new InvalidSessionTokenException(reason);
        }
        return UUID.fromString(value);
    }
}

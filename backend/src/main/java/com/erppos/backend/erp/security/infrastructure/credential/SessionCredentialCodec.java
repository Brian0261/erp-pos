package com.erppos.backend.erp.security.infrastructure.credential;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Credencial opaca de sesion (SEC-SESSION-1D). Formato exacto y canonico: {@code v1.<selector>.<secreto>} con el
 * selector (UUID de la sesion, 16 bytes) en 22 caracteres base64url y el secreto (256 bits de {@link SecureRandom})
 * en 43. Sin padding, sin espacios y sin bits de relleno no nulos: el valor se decodifica y se vuelve a codificar y
 * solo se acepta si resulta identico. El selector no autentica; la autenticacion es la comparacion en tiempo
 * constante del hash derivado del secreto. El texto del secreto no se persiste ni se registra.
 *
 * <p>Derivaciones independientes con separacion de dominio y version (ninguna sirve como otra):
 * <ul>
 *   <li>almacenamiento: {@code SHA-256("inktoy/session-credential/v1" 0x00 secreto)}</li>
 *   <li>CSRF: {@code HMAC-SHA256(secreto, "inktoy/csrf/v1")}</li>
 * </ul>
 * El {@code binding_id} es un UUID aleatorio independiente que no se deriva del secreto ni forma parte de la cookie.
 */
public final class SessionCredentialCodec {

    public static final String VERSION_PREFIX = "v1.";
    public static final int SELECTOR_CHARS = 22;
    public static final int SECRET_CHARS = 43;
    public static final int VALUE_LENGTH = VERSION_PREFIX.length() + SELECTOR_CHARS + 1 + SECRET_CHARS;
    public static final int SECRET_BYTES = 32;
    public static final int HASH_BYTES = 32;
    public static final int CSRF_CHARS = 43;

    private static final Pattern FORMAT = Pattern.compile("^v1\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}$");
    private static final byte[] HASH_DOMAIN = "inktoy/session-credential/v1".getBytes(StandardCharsets.US_ASCII);
    private static final byte[] CSRF_LABEL = "inktoy/csrf/v1".getBytes(StandardCharsets.US_ASCII);
    private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODER = Base64.getUrlDecoder();

    private final SecureRandom random;

    public SessionCredentialCodec() {
        this(new SecureRandom());
    }

    /** Solo pruebas: permite una fuente determinista (nunca en produccion). */
    public SessionCredentialCodec(SecureRandom random) {
        this.random = random;
    }

    /** Credencial recien emitida. El secreto en claro solo existe en la cookie de la respuesta de login. */
    public Issued issue() {
        UUID sessionId = UUID.randomUUID();
        UUID bindingId = UUID.randomUUID();
        byte[] secret = new byte[SECRET_BYTES];
        random.nextBytes(secret);
        try {
            String value = VERSION_PREFIX + ENCODER.encodeToString(uuidBytes(sessionId)) + '.' + ENCODER.encodeToString(secret);
            return new Issued(sessionId, bindingId, value, hash(secret), csrf(secret));
        } finally {
            Arrays.fill(secret, (byte) 0);
        }
    }

    /** Parseo canonico. Cualquier desviacion (longitud, alfabeto, relleno, version) devuelve vacio. */
    public Optional<Parsed> parse(String value) {
        if (value == null || value.length() != VALUE_LENGTH || !FORMAT.matcher(value).matches()) {
            return Optional.empty();
        }
        String selectorText = value.substring(VERSION_PREFIX.length(), VERSION_PREFIX.length() + SELECTOR_CHARS);
        String secretText = value.substring(VERSION_PREFIX.length() + SELECTOR_CHARS + 1);
        try {
            byte[] selectorBytes = DECODER.decode(selectorText);
            byte[] secret = DECODER.decode(secretText);
            if (selectorBytes.length != 16 || secret.length != SECRET_BYTES
                    || !ENCODER.encodeToString(selectorBytes).equals(selectorText)
                    || !ENCODER.encodeToString(secret).equals(secretText)) {
                return Optional.empty();
            }
            ByteBuffer buffer = ByteBuffer.wrap(selectorBytes);
            UUID sessionId = new UUID(buffer.getLong(), buffer.getLong());
            return Optional.of(new Parsed(sessionId, secret));
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
    }

    public static byte[] hash(byte[] secret) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(HASH_DOMAIN);
            digest.update((byte) 0);
            return digest.digest(secret);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    public static String csrf(byte[] secret) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            return ENCODER.encodeToString(mac.doFinal(CSRF_LABEL));
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("HMAC-SHA256 unavailable", ex);
        }
    }

    /** Comparacion en tiempo constante entre el hash almacenado y el derivado del secreto presentado. */
    public static boolean matches(byte[] storedHash, byte[] presentedSecret) {
        return storedHash != null && storedHash.length == HASH_BYTES
                && MessageDigest.isEqual(storedHash, hash(presentedSecret));
    }

    /** Comparacion en tiempo constante de dos tokens CSRF canonicos (43 caracteres base64url). */
    public static boolean csrfEquals(String expected, String presented) {
        return expected != null && presented != null && presented.length() == CSRF_CHARS
                && MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII),
                presented.getBytes(StandardCharsets.US_ASCII));
    }

    private static byte[] uuidBytes(UUID id) {
        return ByteBuffer.allocate(16).putLong(id.getMostSignificantBits()).putLong(id.getLeastSignificantBits()).array();
    }

    /** Resultado de emitir: {@code cookieValue} y {@code csrfToken} no deben registrarse. */
    public record Issued(UUID sessionId, UUID bindingId, String cookieValue, byte[] credentialHash, String csrfToken) {
        @Override
        public String toString() {
            return "Issued[redacted]";
        }
    }

    /** Credencial presentada y parseada; el secreto debe borrarse tras usarlo ({@link #clear()}). */
    public record Parsed(UUID sessionId, byte[] secret) {
        public void clear() {
            Arrays.fill(secret, (byte) 0);
        }

        @Override
        public String toString() {
            return "Parsed[redacted]";
        }
    }
}

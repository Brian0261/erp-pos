package com.erppos.backend.erp.security.infrastructure.credential;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import com.erppos.backend.erp.security.application.password.PasswordPolicy;

/** Formats approved for this deployment, validated before asking either library to perform a KDF. */
public final class MixedPasswordEncoder implements PasswordEncoder {
    private static final Pattern BCRYPT = Pattern.compile(
            "\\$(?:2[aby]\\$10|2a\\$06)\\$[./A-Za-z0-9]{21}[.Oeu][./A-Za-z0-9]{30}[.CGKOSWaeimquy26]");
    private static final String PHC_HEADER = "$argon2id$v=19$m=19456,t=2,p=1$";
    private static final int BCRYPT_MAX_BYTES = 72;

    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(10);
    private final Argon2PasswordEncoder argon2 = new Argon2PasswordEncoder(16, 32, 1, 19456, 2);
    private final String dummyInput = UUID.randomUUID().toString();
    private final String dummyBcrypt = bcrypt.encode(dummyInput);
    private final String dummyArgon = argon2.encode(dummyInput);
    private final boolean argonLoginOnly;

    public MixedPasswordEncoder() {
        this(false);
    }

    public MixedPasswordEncoder(boolean argonLoginOnly) {
        this.argonLoginOnly = argonLoginOnly;
    }

    public enum Result {
        MATCH, WRONG_PASSWORD, BCRYPT_LIMIT, UNSUPPORTED
    }

    @Override
    public String encode(CharSequence rawPassword) {
        if (!PasswordPolicy.validVerificationInput(rawPassword)
                || Character.codePointCount(rawPassword, 0, rawPassword.length()) > PasswordPolicy.MAX_CODE_POINTS) {
            throw new IllegalArgumentException("Password cannot be encoded");
        }
        return argon2.encode(rawPassword);
    }

    @Override
    public boolean matches(CharSequence rawPassword, String encodedPassword) {
        return verify(rawPassword, encodedPassword, false) == Result.MATCH;
    }

    /** Public login gives both formats comparable, bounded work while mixed credentials are supported. */
    public Result verifyLogin(CharSequence rawPassword, String encodedPassword) {
        if (argonLoginOnly) {
            if (verificationFormat(rawPassword, encodedPassword) == Format.ARGON) {
                return argon2.matches(rawPassword, encodedPassword) ? Result.MATCH : Result.WRONG_PASSWORD;
            }
            argon2.matches(dummyInput, dummyArgon);
            return Result.UNSUPPORTED;
        }
        return verify(rawPassword, encodedPassword, true);
    }

    public boolean canVerifyLogin(CharSequence rawPassword, String encodedPassword) {
        Format format = verificationFormat(rawPassword, encodedPassword);
        return argonLoginOnly ? format == Format.ARGON : format != Format.NONE;
    }

    public boolean argonLoginOnly() {
        return argonLoginOnly;
    }

    public boolean canVerify(CharSequence rawPassword, String encodedPassword) {
        return verificationFormat(rawPassword, encodedPassword) != Format.NONE;
    }

    private static Format verificationFormat(CharSequence rawPassword, String encodedPassword) {
        if (!PasswordPolicy.validVerificationInput(rawPassword)) return Format.NONE;
        if (isBcrypt(encodedPassword)
                && rawPassword.toString().getBytes(StandardCharsets.UTF_8).length <= BCRYPT_MAX_BYTES) return Format.BCRYPT;
        if (isArgon2id(encodedPassword)
                && Character.codePointCount(rawPassword, 0, rawPassword.length()) <= PasswordPolicy.MAX_CODE_POINTS) return Format.ARGON;
        return Format.NONE;
    }

    private Result verify(CharSequence rawPassword, String encodedPassword, boolean publicLogin) {
        Format format = verificationFormat(rawPassword, encodedPassword);
        boolean realBcrypt = format == Format.BCRYPT;
        boolean realArgon = format == Format.ARGON;

        boolean bcryptMatch = realBcrypt && bcrypt.matches(rawPassword, encodedPassword);
        if (publicLogin && !realBcrypt) bcrypt.matches(dummyInput, dummyBcrypt);
        boolean argonMatch = realArgon && argon2.matches(rawPassword, encodedPassword);
        if (publicLogin && !realArgon) argon2.matches(dummyInput, dummyArgon);

        if (bcryptMatch || argonMatch) return Result.MATCH;
        if (format != Format.NONE) return Result.WRONG_PASSWORD;
        if (isBcrypt(encodedPassword)) return Result.BCRYPT_LIMIT;
        return Result.UNSUPPORTED;
    }

    private static boolean isBcrypt(String encodedPassword) {
        return encodedPassword != null && encodedPassword.length() == 60 && BCRYPT.matcher(encodedPassword).matches();
    }

    private enum Format { NONE, BCRYPT, ARGON }

    public static boolean isArgon2id(String encoded) {
        if (encoded == null || encoded.length() != 97 || !encoded.startsWith(PHC_HEADER)) return false;
        int separator = PHC_HEADER.length() + 22;
        return encoded.charAt(separator) == '$'
                && canonicalBase64(encoded.substring(PHC_HEADER.length(), separator), 16)
                && canonicalBase64(encoded.substring(separator + 1), 32);
    }

    private static boolean canonicalBase64(String value, int bytes) {
        try {
            byte[] decoded = Base64.getDecoder().decode(value);
            return decoded.length == bytes && Base64.getEncoder().withoutPadding().encodeToString(decoded).equals(value);
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }
}

package com.erppos.backend.erp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

import org.junit.jupiter.api.Test;

import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;

/**
 * El ejecutor de mantenimiento de credenciales (alta y restablecimiento con doble control) se empaqueta aparte con cuatro bibliotecas del JAR web.
 * Spring Framework 7 sustituyo {@code spring-jcl} por {@code commons-logging} y dejo {@code build.ps1} sin poder construirlo: la lista del script
 * debe coincidir con las dependencias reales y bastar por si sola para calcular el resumen Argon2id.
 */
class CredentialMaintenanceBundleTest {

    @Test
    void theFourListedLibrariesExistAndAreEnoughToHashACredential() throws Exception {
        String script = Files.readString(Path.of("credential-maintenance", "build.ps1"));
        var listed = Pattern.compile("BOOT-INF/lib/\\(([a-z0-9|-]+)\\)-").matcher(script);
        assertTrue(listed.find(), "build.ps1 debe declarar sus bibliotecas");
        List<File> libraries = Arrays.stream(System.getProperty("java.class.path").split(Pattern.quote(File.pathSeparator))).map(File::new)
                .filter(file -> file.getName().matches("(" + listed.group(1) + ")-[\\w.-]+\\.jar")).toList();
        assertEquals(4, libraries.size(), libraries.toString());

        URL[] bundle = new URL[5];
        for (int i = 0; i < 4; i++) bundle[i] = libraries.get(i).toURI().toURL();
        bundle[4] = MixedPasswordEncoder.class.getProtectionDomain().getCodeSource().getLocation();
        try (var isolated = new URLClassLoader(bundle, ClassLoader.getPlatformClassLoader())) {
            Class<?> encoder = isolated.loadClass(MixedPasswordEncoder.class.getName());
            Object hash = encoder.getMethod("encode", CharSequence.class).invoke(encoder.getConstructor().newInstance(), "Frase sintética de prueba");
            assertTrue(hash.toString().contains("$argon2id$"));
        }
    }
}

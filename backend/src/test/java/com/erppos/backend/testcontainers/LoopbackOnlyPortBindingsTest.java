package com.erppos.backend.testcontainers;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.ServiceLoader;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.testcontainers.core.CreateContainerCmdModifier;
import org.testcontainers.shaded.com.github.dockerjava.core.command.CreateContainerCmdImpl;

import com.github.dockerjava.api.command.CreateContainerCmd;
import com.github.dockerjava.api.model.Bind;
import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.HostConfig;
import com.github.dockerjava.api.model.Ports;

/**
 * CI-RESILIENCE-2A-OBS-RETIRE: pruebas del modificador de enlaces solo-loopback con objetos de configuracion. Ningun
 * servicio real se expone: los controles negativos son comandos sinteticos que nunca llegan a Docker.
 */
class LoopbackOnlyPortBindingsTest {

    private static final String SERVICE = "META-INF/services/org.testcontainers.core.CreateContainerCmdModifier";
    private final LoopbackOnlyPortBindings modifier = new LoopbackOnlyPortBindings();

    private static CreateContainerCmd command() {
        return new CreateContainerCmdImpl(request -> null, null, "synthetic/image:1").withHostConfig(HostConfig.newHostConfig());
    }

    private static CreateContainerCmd command(Ports ports) {
        CreateContainerCmd cmd = command();
        cmd.getHostConfig().withPortBindings(ports);
        return cmd;
    }

    private static Ports ports(ExposedPort port, Ports.Binding... bindings) {
        Ports ports = new Ports();
        for (Ports.Binding binding : bindings) {
            ports.bind(port, binding);
        }
        return ports;
    }

    private static Ports.Binding[] bindingsOf(CreateContainerCmd cmd, ExposedPort port) {
        return cmd.getHostConfig().getPortBindings().getBindings().get(port);
    }

    // ---------- all-interfaces requests are contained ----------

    @Test
    void theTestcontainersDefaultBindingBecomesLoopbackKeepingTheDynamicHostPort() {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty()));
        assertSame(cmd, modifier.modify(cmd));
        Ports.Binding[] bindings = bindingsOf(cmd, ExposedPort.tcp(5432));
        assertEquals(1, bindings.length);
        assertEquals("127.0.0.1", bindings[0].getHostIp());
        assertTrue(bindings[0].getHostPortSpec() == null || bindings[0].getHostPortSpec().isEmpty(), "the host port stays dynamic");
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  ", "0.0.0.0", "::", "0:0:0:0:0:0:0:0", "::0", "::ffff:0.0.0.0"})
    void everyAllInterfacesHostIpIsRebound(String hostIp) {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), new Ports.Binding(hostIp, "6543")));
        modifier.modify(cmd);
        Ports.Binding[] bindings = bindingsOf(cmd, ExposedPort.tcp(5432));
        assertEquals(1, bindings.length);
        assertEquals("127.0.0.1", bindings[0].getHostIp());
        assertEquals("6543", bindings[0].getHostPortSpec(), "a requested host port is kept");
    }

    @Test
    void aPortExposedWithoutAnyBindingIsContainedOnLoopbackInsteadOfBeingLeftForDocker() {
        Ports ports = new Ports();
        ports.add(new com.github.dockerjava.api.model.PortBinding(Ports.Binding.empty(), ExposedPort.tcp(8080)));
        ports.getBindings().put(ExposedPort.tcp(9090), null);
        ports.getBindings().put(ExposedPort.tcp(9091), new Ports.Binding[0]);
        CreateContainerCmd cmd = command(ports);
        modifier.modify(cmd);
        for (int port : new int[] {8080, 9090, 9091}) {
            Ports.Binding[] bindings = bindingsOf(cmd, ExposedPort.tcp(port));
            assertEquals(1, bindings.length, "port " + port);
            assertEquals("127.0.0.1", bindings[0].getHostIp());
        }
    }

    @Test
    void aNullBindingInsideTheArrayIsContainedToo() {
        Ports ports = new Ports();
        ports.getBindings().put(ExposedPort.tcp(5432), new Ports.Binding[] {null});
        CreateContainerCmd cmd = command(ports);
        modifier.modify(cmd);
        assertEquals("127.0.0.1", bindingsOf(cmd, ExposedPort.tcp(5432))[0].getHostIp());
    }

    // ---------- explicit addresses ----------

    @ParameterizedTest
    @ValueSource(strings = {"127.0.0.1", "127.0.0.2", "::1", "0:0:0:0:0:0:0:1"})
    void anExplicitLoopbackIsKept(String hostIp) {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), new Ports.Binding(hostIp, null)));
        modifier.modify(cmd);
        assertEquals(hostIp, bindingsOf(cmd, ExposedPort.tcp(5432))[0].getHostIp());
    }

    @ParameterizedTest
    @ValueSource(strings = {"192.168.1.10", "10.0.0.5", "172.17.0.1", "8.8.8.8", "169.254.1.1", "fe80::1", "2001:db8::1", "fd00::1",
            "::ffff:192.168.0.1", "localhost", "example.com", "host.docker.internal", "0.0.0.0/0", "127.0.0.1;x", "1.2.3", "::g"})
    void anExplicitNonLoopbackOrNonLiteralAddressIsRefusedWithoutTouchingTheCommand(String hostIp) {
        Ports requested = ports(ExposedPort.tcp(5432), new Ports.Binding(hostIp, "5432"));
        CreateContainerCmd cmd = command(requested);
        IllegalStateException refused = assertThrows(IllegalStateException.class, () -> modifier.modify(cmd), hostIp);
        assertTrue(refused.getMessage().startsWith("INKTOY_QA_LOOPBACK_ONLY"));
        assertFalse(refused.getMessage().contains(hostIp), "the refusal does not echo the requested address");
        assertSame(requested, cmd.getHostConfig().getPortBindings(), "a refused command keeps its original bindings");
    }

    @Test
    void oneUnsafeBindingAmongSafeOnesRefusesTheWholeContainer() {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty(), new Ports.Binding("192.168.1.10", null)));
        assertThrows(IllegalStateException.class, () -> modifier.modify(cmd));
    }

    // ---------- publish-all and network modes ----------

    @Test
    void publishAllIsRefusedBecauseItBindsEveryExposedPortOnEveryInterface() {
        CreateContainerCmd withBindings = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty()));
        withBindings.getHostConfig().withPublishAllPorts(true);
        assertThrows(IllegalStateException.class, () -> modifier.modify(withBindings));
        CreateContainerCmd withoutBindings = command();
        withoutBindings.getHostConfig().withPublishAllPorts(true);
        assertThrows(IllegalStateException.class, () -> modifier.modify(withoutBindings));
    }

    @Test
    void publishAllFalseOrAbsentIsAccepted() {
        CreateContainerCmd explicit = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty()));
        explicit.getHostConfig().withPublishAllPorts(false);
        modifier.modify(explicit);
        assertEquals("127.0.0.1", bindingsOf(explicit, ExposedPort.tcp(5432))[0].getHostIp());
        assertFalse(Boolean.TRUE.equals(explicit.getHostConfig().getPublishAllPorts()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"host", "HOST", " Host "})
    void theHostNetworkIsRefusedWithOrWithoutBindingsBecauseItBypassesThem(String mode) {
        CreateContainerCmd withBindings = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty()));
        withBindings.getHostConfig().withNetworkMode(mode);
        assertThrows(IllegalStateException.class, () -> modifier.modify(withBindings));
        CreateContainerCmd withoutBindings = command();
        withoutBindings.getHostConfig().withNetworkMode(mode);
        assertThrows(IllegalStateException.class, () -> modifier.modify(withoutBindings));
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"default", "bridge", "none", "container:0123456789ab", "testcontainers-network-1", "hostile-network"})
    void everyOtherNetworkModeKeepsItsModeAndIsContained(String mode) {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty()));
        cmd.getHostConfig().withNetworkMode(mode);
        modifier.modify(cmd);
        assertEquals(mode, cmd.getHostConfig().getNetworkMode());
        assertEquals("127.0.0.1", bindingsOf(cmd, ExposedPort.tcp(5432))[0].getHostIp());
    }

    // ---------- containers without published ports are not altered ----------

    @Test
    void aContainerWithoutPublishedPortsIsNotAltered() {
        // Docker-java leaves the bindings unset (null) on a fresh HostConfig: exposed but not published.
        CreateContainerCmd cmd = command();
        cmd.withExposedPorts(ExposedPort.tcp(8080)).withName("synthetic-no-ports");
        HostConfig hostConfig = cmd.getHostConfig();
        assertNull(hostConfig.getPortBindings());
        assertSame(cmd, modifier.modify(cmd));
        assertSame(hostConfig, cmd.getHostConfig());
        assertNull(hostConfig.getPortBindings(), "nothing is published, nothing is added");
        assertEquals("synthetic-no-ports", cmd.getName());
    }

    @Test
    void emptyBindingsAreNotAlteredEither() {
        Ports empty = new Ports();
        CreateContainerCmd cmd = command(empty);
        assertSame(cmd, modifier.modify(cmd));
        assertSame(empty, cmd.getHostConfig().getPortBindings());
        assertTrue(empty.getBindings().isEmpty());
    }

    @Test
    void aCommandWithoutHostConfigIsLeftAlone() {
        CreateContainerCmd cmd = command().withHostConfig(null);
        assertNull(cmd.getHostConfig());
        assertSame(cmd, modifier.modify(cmd));
        assertNull(cmd.getHostConfig());
    }

    // ---------- what is preserved ----------

    @Test
    void severalPortsAndSeveralBindingsPerPortKeepTheirInternalPortsAndHostPorts() {
        Ports requested = new Ports();
        requested.bind(ExposedPort.tcp(5432), Ports.Binding.empty());
        requested.bind(ExposedPort.tcp(5432), new Ports.Binding("0.0.0.0", "15432"));
        requested.bind(ExposedPort.tcp(5432), new Ports.Binding("::1", "25432"));
        requested.bind(ExposedPort.tcp(8080), new Ports.Binding("", "18080-18090"));
        requested.bind(ExposedPort.udp(5353), Ports.Binding.empty());
        CreateContainerCmd cmd = command(requested);
        modifier.modify(cmd);

        Map<ExposedPort, Ports.Binding[]> result = cmd.getHostConfig().getPortBindings().getBindings();
        assertEquals(3, result.size());
        List<String> postgres = new ArrayList<>();
        for (Ports.Binding binding : result.get(ExposedPort.tcp(5432))) {
            postgres.add(binding.getHostIp() + ":" + (binding.getHostPortSpec() == null ? "" : binding.getHostPortSpec()));
        }
        Collections.sort(postgres);
        assertEquals(List.of("127.0.0.1:", "127.0.0.1:15432", "::1:25432"), postgres);
        assertEquals("127.0.0.1", result.get(ExposedPort.tcp(8080))[0].getHostIp());
        assertEquals("18080-18090", result.get(ExposedPort.tcp(8080))[0].getHostPortSpec(), "a requested range is kept");
        assertEquals("127.0.0.1", result.get(ExposedPort.udp(5353))[0].getHostIp());
    }

    @Test
    void requestsThatCollapseToTheSameLoopbackBindingAreOneBinding() {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty(), new Ports.Binding("0.0.0.0", null),
                new Ports.Binding("::", null), new Ports.Binding("127.0.0.1", null)));
        modifier.modify(cmd);
        assertEquals(1, bindingsOf(cmd, ExposedPort.tcp(5432)).length, "docker would reject the duplicate");
    }

    @Test
    void everythingElseOfTheContainerIsPreserved() {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty()));
        cmd.withName("synthetic-name").withLabels(Map.of("org.testcontainers", "true", "org.testcontainers.sessionId", "synthetic"))
                .withExposedPorts(ExposedPort.tcp(5432)).withEnv("SYNTHETIC=1");
        cmd.getHostConfig().withBinds(Bind.parse("/synthetic/path:/data")).withNetworkMode("bridge").withPrivileged(false);
        modifier.modify(cmd);
        assertEquals("synthetic/image:1", cmd.getImage());
        assertEquals("synthetic-name", cmd.getName());
        assertEquals(Map.of("org.testcontainers", "true", "org.testcontainers.sessionId", "synthetic"), cmd.getLabels());
        assertArrayEquals(new ExposedPort[] {ExposedPort.tcp(5432)}, cmd.getExposedPorts());
        assertArrayEquals(new String[] {"SYNTHETIC=1"}, cmd.getEnv());
        assertEquals("bridge", cmd.getHostConfig().getNetworkMode());
        assertEquals(1, cmd.getHostConfig().getBinds().length);
        assertFalse(Boolean.TRUE.equals(cmd.getHostConfig().getPrivileged()));
    }

    @Test
    void applyingTheModifierTwiceChangesNothing() {
        CreateContainerCmd cmd = command(ports(ExposedPort.tcp(5432), Ports.Binding.empty(), new Ports.Binding("::", "7000")));
        modifier.modify(cmd);
        Map<ExposedPort, Ports.Binding[]> once = Map.copyOf(cmd.getHostConfig().getPortBindings().getBindings());
        modifier.modify(cmd);
        assertEquals(once.keySet(), cmd.getHostConfig().getPortBindings().getBindings().keySet());
        for (Ports.Binding[] bindings : cmd.getHostConfig().getPortBindings().getBindings().values()) {
            for (Ports.Binding binding : bindings) {
                assertEquals("127.0.0.1", binding.getHostIp());
            }
        }
        assertEquals(2, bindingsOf(cmd, ExposedPort.tcp(5432)).length);
    }

    // ---------- registration: test classpath only ----------

    @Test
    void testcontainersLoadsExactlyThisModifierThroughServiceLoader() {
        List<CreateContainerCmdModifier> loaded = new ArrayList<>();
        ServiceLoader.load(CreateContainerCmdModifier.class).forEach(loaded::add);
        assertEquals(1, loaded.stream().filter(LoopbackOnlyPortBindings.class::isInstance).count());
    }

    @Test
    void theDescriptorIsDeclaredOnlyByTestResourcesAndListsOnlyThisModifier() throws IOException {
        List<URL> descriptors = Collections.list(Thread.currentThread().getContextClassLoader().getResources(SERVICE));
        assertFalse(descriptors.isEmpty());
        for (URL descriptor : descriptors) {
            assertTrue(descriptor.toString().contains("test-classes"), "descriptor outside the test classpath: " + descriptor);
            try (var lines = new java.io.BufferedReader(new java.io.InputStreamReader(descriptor.openStream(), StandardCharsets.UTF_8))) {
                assertEquals(List.of("com.erppos.backend.testcontainers.LoopbackOnlyPortBindings"),
                        lines.lines().map(String::trim).filter(line -> !line.isEmpty() && !line.startsWith("#")).toList());
            }
        }
    }

    @Test
    void nothingOfTheIsolationReachesTheProductiveClassesOrResources() {
        Path module = Path.of("").toAbsolutePath();
        assertTrue(Files.isRegularFile(module.resolve("pom.xml")) && Files.isDirectory(module.resolve("src/main")), "run from the backend module: " + module);
        assertFalse(Files.exists(module.resolve("src/main/resources/" + SERVICE)));
        assertFalse(Files.exists(module.resolve("src/main/java/com/erppos/backend/testcontainers")));
        assertFalse(Files.exists(module.resolve("target/classes/" + SERVICE)), "not in the compiled productive classes");
        assertFalse(Files.exists(module.resolve("target/classes/com/erppos/backend/testcontainers")), "not in the compiled productive classes");
        String location = LoopbackOnlyPortBindings.class.getProtectionDomain().getCodeSource().getLocation().toString();
        assertTrue(location.endsWith("test-classes/"), "loaded from the test output only: " + location);
    }
}

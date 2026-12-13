package com.erppos.backend.testcontainers;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.PostgreSQLContainer;

import com.github.dockerjava.api.DockerClient;
import com.github.dockerjava.api.command.InspectContainerResponse;
import com.github.dockerjava.api.model.Container;
import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.Ports;

/**
 * CI-RESILIENCE-2A-OBS-RETIRE: el aislamiento efectivo de los servicios efimeros de ESTA ejecucion, inspeccionado en Docker
 * y desde la red del anfitrion. Un PostgreSQL propio y desechable (sin Spring ni pool) hace de servicio; los demas
 * contenedores de la sesion (Ryuk y los PostgreSQL compartidos que ya levanto la suite) se inspeccionan sin tocarlos.
 */
class LoopbackOnlyContainerBindingIntegrationTest {

    private static final String LOOPBACK = "127.0.0.1";

    @Test
    void everyServiceOfThisRunPublishesOnlyOnLoopbackAndIsNotReachableFromAnyOtherInterface() throws Exception {
        try (PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine")) {
            postgres.start();
            DockerClient docker = DockerClientFactory.instance().client();

            // 1) The service itself: effective binding on loopback, dynamic host port, internal port 5432 preserved.
            InspectContainerResponse inspected = docker.inspectContainerCmd(postgres.getContainerId()).exec();
            Map<ExposedPort, Ports.Binding[]> requested = inspected.getHostConfig().getPortBindings().getBindings();
            Map<ExposedPort, Ports.Binding[]> effective = inspected.getNetworkSettings().getPorts().getBindings();
            assertEquals(List.of(ExposedPort.tcp(5432)), new ArrayList<>(requested.keySet()), "the internal port is preserved");
            assertLoopbackOnly("postgres requested", requested);
            assertLoopbackOnly("postgres effective", effective);
            Ports.Binding published = effective.get(ExposedPort.tcp(5432))[0];
            assertEquals(postgres.getMappedPort(5432), Integer.parseInt(published.getHostPortSpec()), "the dynamic host port is the one Testcontainers uses");
            assertFalse(Boolean.TRUE.equals(inspected.getHostConfig().getPublishAllPorts()));

            // 2) Every other container of this session (Ryuk included) is isolated too.
            List<Container> session = sessionContainers(docker);
            List<String> images = session.stream().map(Container::getImage).toList();
            assertTrue(images.stream().anyMatch(image -> image.startsWith("testcontainers/ryuk")), "the reaper of this run is inspected: " + images);
            for (Container container : session) {
                InspectContainerResponse other = docker.inspectContainerCmd(container.getId()).exec();
                assertLoopbackOnly(container.getImage() + " requested", other.getHostConfig().getPortBindings().getBindings());
                assertLoopbackOnly(container.getImage() + " effective", other.getNetworkSettings().getPorts().getBindings());
                assertFalse("host".equalsIgnoreCase(other.getHostConfig().getNetworkMode()), container.getImage() + " must not use the host network");
            }

            // 3) The service works through loopback, with the synthetic identity of the disposable container.
            String url = "jdbc:postgresql://" + LOOPBACK + ":" + published.getHostPortSpec() + "/" + postgres.getDatabaseName();
            try (Connection connection = DriverManager.getConnection(url, postgres.getUsername(), postgres.getPassword());
                 ResultSet row = connection.createStatement().executeQuery("select current_user, current_database()")) {
                assertTrue(row.next());
                assertEquals(postgres.getUsername(), row.getString(1));
                assertEquals(postgres.getDatabaseName(), row.getString(2));
            }

            // 4) No listener of this service on any other interface of the host (IPv4 and IPv6 addresses alike).
            int port = Integer.parseInt(published.getHostPortSpec());
            for (InetAddress address : nonLoopbackAddresses()) {
                assertNotReachable(address, port);
            }
        }
    }

    private static void assertLoopbackOnly(String what, Map<ExposedPort, Ports.Binding[]> bindings) {
        for (Map.Entry<ExposedPort, Ports.Binding[]> entry : bindings.entrySet()) {
            Ports.Binding[] list = entry.getValue();
            assertNotNull(list, what + " " + entry.getKey() + " has no binding");
            assertTrue(list.length > 0, what + " " + entry.getKey() + " has no binding");
            for (Ports.Binding binding : list) {
                String hostIp = binding.getHostIp();
                assertTrue(LOOPBACK.equals(hostIp) || "::1".equals(hostIp), what + " " + entry.getKey() + " binds to '" + hostIp + "'");
            }
        }
    }

    /** Containers created by this JVM (the session label Testcontainers puts on everything it starts). */
    private static List<Container> sessionContainers(DockerClient docker) {
        String sessionId = DockerClientFactory.SESSION_ID;
        List<Container> own = new ArrayList<>(docker.listContainersCmd().withShowAll(true)
                .withLabelFilter(Map.of("org.testcontainers.sessionId", sessionId)).exec());
        if (own.stream().noneMatch(container -> container.getImage().startsWith("testcontainers/ryuk"))) {
            // The reaper carries its own naming: find it by the session in its name.
            docker.listContainersCmd().withShowAll(true).withNameFilter(List.of("testcontainers-ryuk-" + sessionId)).exec().forEach(own::add);
        }
        Map<String, Container> unique = new LinkedHashMap<>();
        own.forEach(container -> unique.put(container.getId(), container));
        return new ArrayList<>(unique.values());
    }

    private static List<InetAddress> nonLoopbackAddresses() throws IOException {
        List<InetAddress> addresses = new ArrayList<>();
        for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!network.isUp() || network.isLoopback()) {
                continue;
            }
            for (InetAddress address : Collections.list(network.getInetAddresses())) {
                if (!address.isLoopbackAddress() && !address.isAnyLocalAddress() && addresses.size() < 12) {
                    addresses.add(address);
                }
            }
        }
        return addresses;
    }

    private static void assertNotReachable(InetAddress address, int port) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address, port), 750);
            throw new AssertionError("the ephemeral PostgreSQL answers on a non-loopback interface: " + address.getHostAddress().replaceAll("%.*", ""));
        } catch (IOException expected) {
            // refused, unreachable or timed out: nothing listens there
        }
    }
}

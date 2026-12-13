package com.erppos.backend.testcontainers;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.testcontainers.core.CreateContainerCmdModifier;

import com.github.dockerjava.api.command.CreateContainerCmd;
import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.HostConfig;
import com.github.dockerjava.api.model.Ports;

/**
 * CI-RESILIENCE-2A-OBS-RETIRE: aislamiento permanente de los servicios efimeros de QA. Testcontainers 1.21 carga este
 * modificador por {@link java.util.ServiceLoader} (descriptor {@code META-INF/services/org.testcontainers.core.CreateContainerCmdModifier},
 * solo en el classpath de pruebas) y lo aplica a TODO contenedor que crea, Ryuk incluido, antes de iniciarlo. Por defecto
 * Testcontainers publica con {@code HostIp} vacio, es decir en 0.0.0.0 y en {@code ::}: cualquier equipo de la red podria
 * alcanzar el PostgreSQL efimero. Aqui cada puerto publicado se re-liga al loopback del anfitrion.
 *
 * <p>Que conserva: puertos internos, seleccion dinamica del puerto del anfitrion (o el puerto/rango fijo que se haya
 * pedido), varios puertos y varios enlaces por puerto, identidad, etiquetas, red y limpieza del contenedor. Que no toca:
 * contenedores sin puertos publicados.
 *
 * <p>Falla cerrado (lanza {@link IllegalStateException}, sin credenciales en el mensaje) cuando no puede garantizar el
 * aislamiento: publicacion de todos los puertos, red del anfitrion (los puertos del contenedor quedarian en las interfaces
 * reales sin pasar por los enlaces) o un enlace explicito a una direccion que no es loopback o que no es un literal IP.
 * No usa DNS.
 */
public final class LoopbackOnlyPortBindings implements CreateContainerCmdModifier {

    static final String IPV4_LOOPBACK = "127.0.0.1";
    private static final Logger LOG = LoggerFactory.getLogger(LoopbackOnlyPortBindings.class);
    /** Solo literales IP: evita cualquier resolucion de nombres al clasificar una direccion. */
    private static final Pattern IP_LITERAL = Pattern.compile("[0-9A-Fa-f:.]+");

    @Override
    public CreateContainerCmd modify(CreateContainerCmd cmd) {
        HostConfig hostConfig = cmd.getHostConfig();
        if (hostConfig == null) {
            return cmd; // sin HostConfig no se publica ningun puerto
        }
        String networkMode = hostConfig.getNetworkMode();
        if (networkMode != null && networkMode.trim().equalsIgnoreCase("host")) {
            throw refuse(cmd, "the host network publishes container ports on every interface without going through bindings");
        }
        if (Boolean.TRUE.equals(hostConfig.getPublishAllPorts())) {
            throw refuse(cmd, "publish-all binds every exposed port on every interface");
        }
        Ports current = hostConfig.getPortBindings();
        if (current == null || current.getBindings().isEmpty()) {
            return cmd; // no published ports: nothing to isolate and nothing to alter
        }

        Ports rebound = new Ports();
        int bindings = 0;
        for (Map.Entry<ExposedPort, Ports.Binding[]> entry : current.getBindings().entrySet()) {
            Set<String> seen = new LinkedHashSet<>();
            Ports.Binding[] requested = entry.getValue();
            if (requested == null || requested.length == 0) {
                requested = new Ports.Binding[] {null}; // exposed without a binding: dynamic port, contained on loopback
            }
            for (Ports.Binding binding : requested) {
                String hostIp = binding == null ? null : binding.getHostIp();
                String hostPort = binding == null ? null : binding.getHostPortSpec();
                String safeIp = loopbackFor(cmd, hostIp);
                if (seen.add(safeIp + '|' + Objects.toString(hostPort, ""))) { // two requests that collapse to one are one
                    rebound.bind(entry.getKey(), new Ports.Binding(safeIp, hostPort));
                    bindings++;
                }
            }
        }
        hostConfig.withPortBindings(rebound);
        LOG.info("INKTOY_QA_LOOPBACK_ONLY image={} ports={} bindings={}", cmd.getImage(), current.getBindings().size(), bindings);
        return cmd;
    }

    /** All-interfaces requests (empty, null, 0.0.0.0, ::) become IPv4 loopback; an explicit loopback stays; anything else is refused. */
    private static String loopbackFor(CreateContainerCmd cmd, String requested) {
        if (requested == null) {
            return IPV4_LOOPBACK;
        }
        String ip = requested.trim();
        if (ip.isEmpty()) {
            return IPV4_LOOPBACK;
        }
        if (ip.length() > 45 || ip.length() > 0 && !IP_LITERAL.matcher(ip).matches()) {
            throw refuse(cmd, "a published port requests a host address that is not an IP literal");
        }
        InetAddress address;
        try {
            address = InetAddress.getByName(ip); // an IP literal never reaches the resolver
        } catch (UnknownHostException e) {
            throw refuse(cmd, "a published port requests an unparseable host address");
        }
        if (address.isAnyLocalAddress()) {
            return IPV4_LOOPBACK;
        }
        if (address.isLoopbackAddress()) {
            return ip.toLowerCase(Locale.ROOT);
        }
        throw refuse(cmd, "a published port explicitly requests a non-loopback host address");
    }

    private static IllegalStateException refuse(CreateContainerCmd cmd, String reason) {
        return new IllegalStateException("INKTOY_QA_LOOPBACK_ONLY refused to create a container of image '" + cmd.getImage() + "': " + reason);
    }
}

package com.erppos.backend.erp.security.application.login;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;

import org.springframework.stereotype.Component;

import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings.AddressMode;
import com.erppos.backend.erp.security.infrastructure.config.CidrBlock;
import com.erppos.backend.erp.security.infrastructure.config.IpLiteral;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Origen del cliente para el throttle. {@code direct}: el par TCP; {@code X-Forwarded-For} se IGNORA. {@code trusted-proxy}:
 * solo si el par TCP esta dentro de los bloques CIDR/IP EXPLICITOS configurados se recorre {@code X-Forwarded-For} de
 * derecha a izquierda y se toma el primer valor NO confiable; un par no confiable nunca puede suplantar su origen. No
 * se usa {@code RemoteIpValve}: su {@code internalProxies} es una expresion regular, no un CIDR. Entradas que no son IP
 * literales (sin DNS) detienen el recorrido en el ultimo salto confiable. IPv6 se agrupa por /64; IPv4-mapeadas se
 * tratan como IPv4. Ninguna direccion en claro se persiste: solo alimenta el HMAC de cubetas.
 */
@Component
public class ClientAddressResolver {

    private final AddressMode mode;
    private final List<CidrBlock> trusted;

    public ClientAddressResolver(AuthSecuritySettings settings) {
        this.mode = settings.addressMode();
        this.trusted = settings.trustedProxies().stream().map(CidrBlock::parse).toList();
    }

    /** Material canonico del origen ("4:a.b.c.d" o "6:<64 bits>"); "x:unknown" si el par no es una IP literal. */
    public String resolve(HttpServletRequest request) {
        Optional<InetAddress> peer = IpLiteral.parse(request.getRemoteAddr());
        if (peer.isEmpty()) {
            return "x:unknown";
        }
        InetAddress client = peer.get();
        if (mode == AddressMode.TRUSTED_PROXY && isTrusted(client)) {
            List<String> chain = forwardedChain(request);
            for (int i = chain.size() - 1; i >= 0; i--) {
                Optional<InetAddress> hop = IpLiteral.parse(chain.get(i));
                if (hop.isEmpty()) {
                    break;
                }
                client = hop.get();
                if (!isTrusted(client)) {
                    break;
                }
            }
        }
        return canonical(client);
    }

    private boolean isTrusted(InetAddress address) {
        for (CidrBlock block : trusted) {
            if (block.contains(address)) {
                return true;
            }
        }
        return false;
    }

    private static List<String> forwardedChain(HttpServletRequest request) {
        List<String> entries = new ArrayList<>();
        for (String header : Collections.list(request.getHeaders("X-Forwarded-For"))) {
            for (String part : header.split(",", -1)) {
                entries.add(part.trim());
            }
        }
        return entries;
    }

    static String canonical(InetAddress address) {
        byte[] bytes = address.getAddress();
        if (address instanceof Inet4Address) {
            return "4:" + (bytes[0] & 0xFF) + "." + (bytes[1] & 0xFF) + "." + (bytes[2] & 0xFF) + "." + (bytes[3] & 0xFF);
        }
        StringBuilder sb = new StringBuilder("6:");
        for (int i = 0; i < 8; i++) {
            sb.append(String.format("%02x", bytes[i] & 0xFF));
        }
        return sb.toString();
    }
}

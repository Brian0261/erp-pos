package com.erppos.backend.erp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import com.erppos.backend.erp.security.application.login.ClientAddressResolver;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecurityProperties;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.config.CidrBlock;

/** R-2: el origen del cliente nunca se toma de una cabecera que un par no confiable pueda escribir. */
class ClientAddressResolverTest {

    private static ClientAddressResolver resolver(String mode, String... proxies) {
        AuthSecurityProperties p = TestAuthSettings.properties();
        p.getClientAddress().setMode(mode);
        p.getClientAddress().setTrustedProxies(List.of(proxies));
        return new ClientAddressResolver(new AuthSecuritySettings(p));
    }

    private static MockHttpServletRequest request(String peer, String... forwarded) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr(peer);
        for (String value : forwarded) {
            request.addHeader("X-Forwarded-For", value);
        }
        return request;
    }

    @Test
    void directModeIgnoresForwardedForEntirely() {
        assertThat(resolver("direct").resolve(request("203.0.113.9", "198.51.100.1")))
                .isEqualTo("4:203.0.113.9");
    }

    @Test
    void anUntrustedPeerCannotImpersonateAnotherSourceEvenInTrustedProxyMode() {
        ClientAddressResolver resolver = resolver("trusted-proxy", "10.0.0.0/8");
        assertThat(resolver.resolve(request("203.0.113.9", "198.51.100.1, 10.1.1.1"))).isEqualTo("4:203.0.113.9");
    }

    @Test
    void aTrustedProxyYieldsTheFirstUntrustedHopFromTheRight() {
        ClientAddressResolver resolver = resolver("trusted-proxy", "10.0.0.0/8");
        // 192.0.2.77 is the real client; the left-most value is attacker-supplied noise and must not be used.
        assertThat(resolver.resolve(request("10.0.0.5", "198.51.100.200, 192.0.2.77, 10.0.0.9"))).isEqualTo("4:192.0.2.77");
    }

    @Test
    void multipleHeaderLinesAreTreatedAsOneChain() {
        ClientAddressResolver resolver = resolver("trusted-proxy", "10.0.0.0/8");
        assertThat(resolver.resolve(request("10.0.0.5", "198.51.100.200", "192.0.2.77, 10.0.0.9"))).isEqualTo("4:192.0.2.77");
    }

    @Test
    void aNonLiteralHopStopsTheWalkAtTheLastTrustedHop() {
        ClientAddressResolver resolver = resolver("trusted-proxy", "10.0.0.0/8");
        assertThat(resolver.resolve(request("10.0.0.5", "evil.example, 10.0.0.9"))).isEqualTo("4:10.0.0.9");
    }

    @Test
    void anAllTrustedChainFallsBackToTheLeftmostTrustedHop() {
        ClientAddressResolver resolver = resolver("trusted-proxy", "10.0.0.0/8");
        assertThat(resolver.resolve(request("10.0.0.5", "10.0.0.7, 10.0.0.9"))).isEqualTo("4:10.0.0.7");
    }

    @Test
    void ipv6IsGroupedBySlash64AndIpv4MappedIsIpv4() {
        ClientAddressResolver resolver = resolver("direct");
        assertThat(resolver.resolve(request("2001:db8:1:2:aaaa:bbbb:cccc:dddd")))
                .isEqualTo(resolver.resolve(request("2001:db8:1:2:1111:2222:3333:4444")));
        assertThat(resolver.resolve(request("2001:db8:1:3::1")))
                .isNotEqualTo(resolver.resolve(request("2001:db8:1:2::1")));
        assertThat(resolver.resolve(request("::ffff:203.0.113.9"))).isEqualTo("4:203.0.113.9");
    }

    @Test
    void aPeerThatIsNotAnIpLiteralIsOneBoundedUnknownSource() {
        assertThat(resolver("direct").resolve(request("not-an-ip"))).isEqualTo("x:unknown");
    }

    @Test
    void trustedProxyConfigurationIsExplicitAndNeverARegex() {
        assertThatThrownBy(() -> resolver("trusted-proxy")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> resolver("trusted-proxy", "10\\..*")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> CidrBlock.parse("0.0.0.0/0")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> CidrBlock.parse("10.0.0.0/33")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> CidrBlock.parse("10.0.0.0/8/8")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> CidrBlock.parse("proxy.internal")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void productiveProfilesCannotRunWithoutOriginLimits() {
        AuthSecurityProperties p = TestAuthSettings.properties();
        p.setDeploymentProfile("production");
        p.setPublicOrigin("https://erp.example.invalid");
        p.getClientAddress().setMode("direct");
        assertThatThrownBy(() -> new AuthSecuritySettings(p)).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("trusted-proxy");
    }
}

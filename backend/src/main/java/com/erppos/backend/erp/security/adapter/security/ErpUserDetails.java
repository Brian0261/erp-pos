package com.erppos.backend.erp.security.adapter.security;

import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.SecurityUser;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

public class ErpUserDetails implements UserDetails {

    private final UUID id;
    private final String username;
    private final String email;
    private final String password;
    private final boolean active;
    private final Set<RoleName> roles;
    private final UUID sessionId;
    private final long securityVersion;
    private final UUID bindingId;

    public ErpUserDetails(UUID id, String username, String email, String password, boolean active, Set<RoleName> roles) {
        this(id, username, email, password, active, roles, null, 0L, null);
    }

    /** Principal de login: lleva el hash (solo para verificar la contrasena) y la version leida con el. */
    public ErpUserDetails(UUID id, String username, String email, String password, boolean active, Set<RoleName> roles,
                          long securityVersion) {
        this(id, username, email, password, active, roles, null, securityVersion, null);
    }

    private ErpUserDetails(UUID id, String username, String email, String password, boolean active, Set<RoleName> roles,
                           UUID sessionId, long securityVersion, UUID bindingId) {
        this.id = id;
        this.username = username;
        this.email = email;
        this.password = password;
        this.active = active;
        this.roles = roles;
        this.sessionId = sessionId;
        this.securityVersion = securityVersion;
        this.bindingId = bindingId;
    }

    /** Principal de admision: sin hash de contrasena, con la sesion admitida y la version de seguridad vigente. */
    public static ErpUserDetails forAdmittedSession(UUID id, String username, String email, Set<RoleName> roles,
                                                    UUID sessionId, long securityVersion, UUID bindingId) {
        return new ErpUserDetails(id, username, email, null, true, roles, sessionId, securityVersion, bindingId);
    }

    public UUID getSessionId() {
        return sessionId;
    }

    /** Vinculacion publica (no secreta) de la sesion admitida; null en el principal de login. */
    public UUID getBindingId() {
        return bindingId;
    }

    public long getSecurityVersion() {
        return securityVersion;
    }

    public UUID getId() {
        return id;
    }

    public String getEmail() {
        return email;
    }

    public Set<RoleName> getRoles() {
        return roles;
    }

    public SecurityUser toDomain() {
        return new SecurityUser(id, username, email, active, roles);
    }

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        return roles.stream()
                .map(role -> new SimpleGrantedAuthority("ROLE_" + role.name()))
                .collect(Collectors.toSet());
    }

    @Override
    public String getPassword() {
        return password;
    }

    @Override
    public String getUsername() {
        return username;
    }

    @Override
    public boolean isAccountNonExpired() {
        return true;
    }

    @Override
    public boolean isAccountNonLocked() {
        return true;
    }

    @Override
    public boolean isCredentialsNonExpired() {
        return true;
    }

    @Override
    public boolean isEnabled() {
        return active;
    }
}


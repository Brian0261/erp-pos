package com.erppos.backend.erp.security.adapter.security;

import com.erppos.backend.erp.security.infrastructure.persistence.UserEntity;
import com.erppos.backend.erp.security.infrastructure.persistence.UserJpaRepository;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.stream.Collectors;

@Service
public class JpaUserDetailsService implements UserDetailsService {

    private final UserJpaRepository userJpaRepository;

    public JpaUserDetailsService(UserJpaRepository userJpaRepository) {
        this.userJpaRepository = userJpaRepository;
    }

    @Override
    public UserDetails loadUserByUsername(String usernameOrEmail) throws UsernameNotFoundException {
        // Un identificador que coincide con mas de una cuenta (username/email son UNIQUE sensibles a mayusculas, la busqueda
        // no) NO selecciona ninguna arbitrariamente: se trata como cuenta inexistente (401 generico, mismo coste de BCrypt).
        List<UserEntity> matches = userJpaRepository
                .findAllByUsernameIgnoreCaseOrEmailIgnoreCase(usernameOrEmail, usernameOrEmail);
        if (matches.size() != 1) {
            throw new UsernameNotFoundException("User not found");
        }
        UserEntity user = matches.get(0);

        return new ErpUserDetails(
                user.getId(),
                user.getUsername(),
                user.getEmail(),
                user.getPasswordHash(),
                user.isActive(),
                user.getRoles().stream().map(role -> role.getName()).collect(Collectors.toSet()),
                user.getSecurityVersion()
        );
    }
}


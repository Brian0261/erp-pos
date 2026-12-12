package com.erppos.backend.erp.security.infrastructure.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface UserJpaRepository extends JpaRepository<UserEntity, UUID> {
    Optional<UserEntity> findByUsernameIgnoreCaseOrEmailIgnoreCase(String username, String email);

    /** Mismas coincidencias que el login (username o email sin distinguir mayusculas, {@code upper()}), solo ids. */
    @Query("select u.id from UserEntity u where upper(u.username) = upper(:identifier) or upper(u.email) = upper(:identifier)")
    List<UUID> findIdsByIdentifier(@Param("identifier") String identifier);

    List<UserEntity> findAllByUsernameIgnoreCaseOrEmailIgnoreCase(String username, String email);
}


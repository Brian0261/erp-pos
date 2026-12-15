package com.erppos.backend.erp.billing.adapter.rest;

import com.erppos.backend.erp.billing.adapter.dto.CompanyBillingProfileRequest;
import com.erppos.backend.erp.billing.adapter.dto.CompanyBillingProfileResponse;
import com.erppos.backend.erp.billing.application.usecase.CompanyBillingProfileUseCase;
import com.erppos.backend.erp.billing.application.usecase.CreateCompanyBillingProfileCommand;
import com.erppos.backend.erp.billing.application.usecase.UpdateCompanyBillingProfileCommand;
import com.erppos.backend.erp.billing.domain.model.BillingEnvironment;
import com.erppos.backend.erp.billing.domain.model.CompanyBillingProfile;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.RequestHeader;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@RestController
@RequestMapping("/api/v1/billing/company-profile")
public class BillingCompanyProfileController {

    private final CompanyBillingProfileUseCase profileUseCase;

    public BillingCompanyProfileController(CompanyBillingProfileUseCase profileUseCase) {
        this.profileUseCase = profileUseCase;
    }

    @PostMapping
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<CompanyBillingProfileResponse> create(
            @RequestParam BillingEnvironment environment, @RequestHeader HttpHeaders headers,
            @Valid @RequestBody CompanyBillingProfileRequest request) {
        if (request.environment()!=environment || Boolean.FALSE.equals(request.active())) throw reject(400,"INVALID_PROFILE");
        if (!"*".equals(BillingProfileEtag.single(headers.get("If-None-Match"))))
            throw reject(400,"INVALID_PROFILE_PRECONDITION");
        CompanyBillingProfile created = profileUseCase.create(new CreateCompanyBillingProfileCommand(
                request.ruc(),
                request.legalName(),
                request.fiscalAddress(),
                request.environment(),
                request.certificatePath(),
                request.certificatePassword(),
                request.certificateSecretRef(),
                request.certificatePasswordSecretRef(),
                request.providerSecretRef(),
                request.certificateAlias(),
                request.secretProvider()
        ),request.actionId(),request.absenceRevision(),request.currentPassword());
        return ResponseEntity.created(URI.create("/api/v1/billing/company-profile?environment=" + environment)).eTag(BillingProfileEtag.from(created)).body(toResponse(created));
    }

    @GetMapping
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<?> get(@RequestParam(defaultValue = "LOCAL") BillingEnvironment environment) {
        var slot = profileUseCase.get(environment);
        if (slot.profile() == null) return ResponseEntity.status(404).body(java.util.Map.of(
                "code","BILLING_PROFILE_NOT_FOUND","absenceRevision",slot.absenceRevision()));
        return ResponseEntity.ok().eTag(BillingProfileEtag.from(slot.profile())).body(toResponse(slot.profile()));
    }

    @PutMapping
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<CompanyBillingProfileResponse> update(
            @RequestParam BillingEnvironment environment, @RequestHeader HttpHeaders headers,
            @Valid @RequestBody CompanyBillingProfileRequest request) {
        if (request.environment()!=environment) throw reject(400,"INVALID_PROFILE");
        CompanyBillingProfile updated = profileUseCase.update(new UpdateCompanyBillingProfileCommand(
                request.ruc(),
                request.legalName(),
                request.fiscalAddress(),
                request.environment(),
                request.certificatePath(),
                request.certificatePassword(),
                request.certificateSecretRef(),
                request.certificatePasswordSecretRef(),
                request.providerSecretRef(),
                request.certificateAlias(),
                request.secretProvider(),
                request.active()
        ),request.actionId(),BillingProfileEtag.parse(headers.get("If-Match"),environment),request.currentPassword());
        return ResponseEntity.ok().eTag(BillingProfileEtag.from(updated)).body(toResponse(updated));
    }

    private CompanyBillingProfileResponse toResponse(CompanyBillingProfile profile) {
        return new CompanyBillingProfileResponse(
                profile.id(),
                profile.ruc(),
                profile.legalName(),
                profile.fiscalAddress(),
                profile.environment(),
                isConfigured(profile.certificateSecretRef()) || isConfigured(profile.certificateAlias()),
                isConfigured(profile.providerSecretRef()),
                profile.certificateAlias(),
                profile.secretProvider(),
                profile.active(),
                profile.createdAt(),
                profile.updatedAt()
        );
    }

    private boolean isConfigured(String value) {
        return value != null && !value.trim().isEmpty();
    }
}


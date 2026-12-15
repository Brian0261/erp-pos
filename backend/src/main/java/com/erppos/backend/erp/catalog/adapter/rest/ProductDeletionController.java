package com.erppos.backend.erp.catalog.adapter.rest;

import com.erppos.backend.erp.catalog.application.service.ProductDeletionService;
import com.erppos.backend.erp.catalog.domain.port.ProductDeletionPort.Review;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/products/{id}")
@PreAuthorize("hasRole('ADMIN')")
public class ProductDeletionController {
    public record DeleteRequest(UUID actionId, String expectedRevision,
            @JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String currentPassword) {
        @Override public String toString() { return "DeleteRequest[redacted]"; }
    }

    private final ProductDeletionService service;
    public ProductDeletionController(ProductDeletionService service) { this.service = service; }

    @GetMapping("/deletion-eligibility")
    public Review review(@PathVariable long id) { return service.review(id); }

    @PostMapping("/permanent-delete")
    public ProductDeletionService.Deleted delete(@PathVariable long id, @RequestBody DeleteRequest request) {
        return service.delete(id, request.actionId(), request.expectedRevision(), request.currentPassword());
    }
}

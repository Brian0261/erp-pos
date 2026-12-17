package com.erppos.backend.erp.sales.adapter.rest;

import com.erppos.backend.erp.sales.adapter.dto.AdministrativeCloseCashRegisterRequest;
import com.erppos.backend.erp.sales.adapter.dto.CashRegisterOperationResponse;
import com.erppos.backend.erp.sales.adapter.dto.CashRegisterResponse;
import com.erppos.backend.erp.sales.adapter.dto.CashRegisterSupervisionResponse;
import com.erppos.backend.erp.sales.adapter.dto.CloseCashRegisterRequest;
import com.erppos.backend.erp.sales.adapter.dto.OpenCashRegisterRequest;
import com.erppos.backend.erp.sales.application.service.CashRegisterAccess;
import com.erppos.backend.erp.sales.application.usecase.AdministrativeCloseCashRegisterCommand;
import com.erppos.backend.erp.sales.application.usecase.CashRegisterSupervisionUseCase;
import com.erppos.backend.erp.sales.application.usecase.CashRegisterUseCase;
import com.erppos.backend.erp.sales.application.usecase.CloseCashRegisterCommand;
import com.erppos.backend.erp.sales.application.usecase.OpenCashRegisterCommand;
import com.erppos.backend.erp.sales.domain.model.CashCloseMode;
import com.erppos.backend.erp.sales.domain.model.CashRegisterSession;
import com.erppos.backend.erp.shared.adapter.dto.PageResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;

@RestController
@RequestMapping("/api/v1/cash-registers")
public class CashRegisterController {

    private final CashRegisterUseCase cashRegisterUseCase;
    private final CashRegisterSupervisionUseCase supervisionUseCase;

    public CashRegisterController(CashRegisterUseCase cashRegisterUseCase, CashRegisterSupervisionUseCase supervisionUseCase) {
        this.cashRegisterUseCase = cashRegisterUseCase;
        this.supervisionUseCase = supervisionUseCase;
    }

    @PostMapping("/open")
    @PreAuthorize("hasAnyRole('CAJERO','ADMIN','SUPERVISOR')")
    public ResponseEntity<CashRegisterResponse> open(@Valid @RequestBody OpenCashRegisterRequest request) {
        CashRegisterSession session = cashRegisterUseCase.open(new OpenCashRegisterCommand(request.openingAmount(), request.notes()));
        return ResponseEntity.created(URI.create("/api/v1/cash-registers/" + session.id())).body(toResponse(session, true));
    }

    @GetMapping("/current")
    @PreAuthorize("hasAnyRole('CAJERO','ADMIN','SUPERVISOR')")
    public ResponseEntity<CashRegisterResponse> current() {
        return ResponseEntity.ok(toResponse(cashRegisterUseCase.current(), true));
    }

    @PostMapping("/{id}/close")
    @PreAuthorize("hasAnyRole('CAJERO','ADMIN','SUPERVISOR')")
    public ResponseEntity<CashRegisterResponse> close(@PathVariable Long id, @Valid @RequestBody CloseCashRegisterRequest request) {
        CashRegisterSession closed = cashRegisterUseCase.close(id, new CloseCashRegisterCommand(request.countedAmount(), request.notes()));
        return ResponseEntity.ok(toResponse(closed, true));
    }

    /** W1: exceptional close of another user's cash, reserved to ADMIN without CAJERO (checked again by the service). */
    @PostMapping("/{id}/administrative-close")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<CashRegisterResponse> closeAdministratively(@PathVariable Long id,
                                                                      @Valid @RequestBody AdministrativeCloseCashRegisterRequest request) {
        CashRegisterSession closed = cashRegisterUseCase.closeAdministratively(id,
                new AdministrativeCloseCashRegisterCommand(request.countedAmount(), request.reason()));
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store").body(toResponse(closed, true, true));
    }

    /** R0: cash sessions of every owner. ADMIN or SUPERVISOR without CAJERO. */
    @GetMapping
    @PreAuthorize("hasAnyRole('ADMIN','SUPERVISOR')")
    public ResponseEntity<PageResponse<CashRegisterSupervisionResponse>> list(
            @RequestParam(defaultValue = "0") @Min(0) @Max(100000) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestParam(required = false) String status) {
        var result = supervisionUseCase.listSessions(status, page, size);
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store").body(new PageResponse<>(
                result.items().stream().map(CashRegisterSupervisionResponse::from).toList(),
                result.page(), result.size(), result.totalItems(), result.totalPages()));
    }

    /** R1: durable operations bound to one selected cash session. */
    @GetMapping("/{id}/operations")
    @PreAuthorize("hasAnyRole('ADMIN','SUPERVISOR')")
    public ResponseEntity<PageResponse<CashRegisterOperationResponse>> operations(
            @PathVariable Long id,
            @RequestParam(defaultValue = "0") @Min(0) @Max(100000) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestParam(required = false) String state) {
        var result = supervisionUseCase.listOperations(id, state, page, size);
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store").body(new PageResponse<>(
                result.items().stream().map(CashRegisterOperationResponse::from).toList(),
                result.page(), result.size(), result.totalItems(), result.totalPages()));
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyRole('CAJERO','ADMIN','SUPERVISOR')")
    public ResponseEntity<CashRegisterResponse> getById(@PathVariable Long id) {
        CashRegisterSession session = cashRegisterUseCase.getById(id);
        boolean supervision = CashRegisterAccess.canReadAcrossOwners(CashRegisterAccess.requireOperator());
        return ResponseEntity.ok(toResponse(session, false, supervision));
    }

    private CashRegisterResponse toResponse(CashRegisterSession session, boolean includeNotes) {
        return toResponse(session, includeNotes, false);
    }

    /** {@code supervision}: the reader is an ADMIN/SUPERVISOR without CAJERO and may see who closed and why. */
    private CashRegisterResponse toResponse(CashRegisterSession session, boolean includeNotes, boolean supervision) {
        boolean showCloser = supervision || session.closeMode() == CashCloseMode.OWNER;
        return new CashRegisterResponse(
                session.id(),
                session.openedByUserId(),
                session.openedAt(),
                session.closedAt(),
                session.openingAmount(),
                session.countedAmount(),
                session.expectedCashAmount(),
                session.differenceAmount(),
                session.status(),
                includeNotes ? session.notes() : null,
                session.closeMode(),
                showCloser ? session.closedByUserId() : null,
                supervision ? session.closeReason() : null
        );
    }
}


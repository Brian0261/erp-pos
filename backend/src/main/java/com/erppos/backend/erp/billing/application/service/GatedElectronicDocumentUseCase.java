package com.erppos.backend.erp.billing.application.service;

import com.erppos.backend.erp.billing.application.usecase.CreateElectronicDocumentFromSaleCommand;
import com.erppos.backend.erp.billing.application.usecase.ElectronicDocumentUseCase;
import com.erppos.backend.erp.billing.domain.model.BillingXmlFile;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocument;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocumentEvidence;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocumentItem;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocumentStatus;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocumentStatusHistory;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocumentType;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.List;

/**
 * COMM-RECOVERY-2 B1. Decorador del caso de uso fiscal: es la unica implementacion que se inyecta en los consumidores.
 *
 * <p>Las cinco mutaciones fiscales (crear desde venta, generar XML, firmar, enviar y reenviar) comprueban la compuerta como
 * primera sentencia y antes de delegar: sin transaccion, bloqueo, lectura de serie, correlativo, historial, intento,
 * evidencia ni llamada al proveedor. Las lecturas historicas autorizadas se delegan sin cambios. El decorador se invoca
 * despues de la admision y de los permisos de rol de la capa REST.</p>
 */
@Primary
@Service
public class GatedElectronicDocumentUseCase implements ElectronicDocumentUseCase {

    private final ElectronicDocumentUseCase delegate;
    private final FiscalIssuanceGate gate;

    public GatedElectronicDocumentUseCase(
            @Qualifier("electronicDocumentApplicationService") ElectronicDocumentUseCase delegate,
            FiscalIssuanceGate gate
    ) {
        this.delegate = delegate;
        this.gate = gate;
    }

    @Override
    public ElectronicDocument createFromSale(Long saleId, CreateElectronicDocumentFromSaleCommand command) {
        gate.assertEnabled();
        return delegate.createFromSale(saleId, command);
    }

    @Override
    public ElectronicDocument generateXml(Long id) {
        gate.assertEnabled();
        return delegate.generateXml(id);
    }

    @Override
    public ElectronicDocument sign(Long id) {
        gate.assertEnabled();
        return delegate.sign(id);
    }

    @Override
    public ElectronicDocument send(Long id) {
        gate.assertEnabled();
        return delegate.send(id);
    }

    @Override
    public ElectronicDocument retrySend(Long id) {
        gate.assertEnabled();
        return delegate.retrySend(id);
    }

    @Override
    public List<ElectronicDocument> list(ElectronicDocumentStatus status, ElectronicDocumentType type, Long saleId,
                                         LocalDate from, LocalDate to) {
        return delegate.list(status, type, saleId, from, to);
    }

    @Override
    public ElectronicDocument getById(Long id) {
        return delegate.getById(id);
    }

    @Override
    public List<ElectronicDocumentItem> items(Long id) {
        return delegate.items(id);
    }

    @Override
    public BillingXmlFile getXml(Long id) {
        return delegate.getXml(id);
    }

    @Override
    public List<ElectronicDocumentEvidence> evidence(Long id) {
        return delegate.evidence(id);
    }

    @Override
    public List<ElectronicDocumentStatusHistory> history(Long id) {
        return delegate.history(id);
    }
}

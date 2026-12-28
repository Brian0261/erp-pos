package com.erppos.backend.erp.sales.application.usecase;

import com.fasterxml.jackson.annotation.JsonPropertyOrder;

/**
 * Intencion de comprobante de una operacion de venta durable.
 *
 * <p>Su texto JSON forma parte del protocolo: {@code intent_hash = SHA-256(origen:quoteId:JSON)} se calcula sobre el texto que
 * emite el serializador y se compara en cada repeticion de la preparacion. El orden de las propiedades se fija aqui de forma
 * explicita, igual al que escribia la linea 3.5.x (orden de declaracion), para que no dependa de los valores por defecto del
 * serializador (Jackson 3 ordena alfabeticamente). Cambiar nombres, orden o tipos invalida las operaciones ya preparadas.
 */
@JsonPropertyOrder({"receiptType", "payload"})
public record ReceiptIntent(String receiptType, Payload payload) {
    @JsonPropertyOrder({"documentType", "billingSeriesId", "customerName", "customerDocument"})
    public record Payload(String documentType, Long billingSeriesId, String customerName, String customerDocument) {}
}

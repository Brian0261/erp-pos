package com.erppos.backend.erp.catalog.domain.port;

import java.util.List;

public interface ProductDeletionPort {
    enum Blocker {
        SALES, PURCHASES, RECEIPTS, QUOTES, STOCK, MOVEMENTS, TRANSFERS, DOCUMENTS,
        ONLINE_PROFILE, DURABLE_OPERATION, INCOMPLETE_HISTORY, INTEGRATION, UNVERIFIED_SCHEMA
    }

    record Review(long id, String sku, String name, boolean active, String revision, List<Blocker> reasons) {
        public Review { reasons = List.copyOf(reasons); }
        @com.fasterxml.jackson.annotation.JsonProperty public boolean eligible() { return reasons.isEmpty(); }
    }

    Review review(long productId, boolean lock);
    void remove(long productId);
}

package com.erppos.backend.erp.catalog.application.service;

import com.erppos.backend.erp.catalog.domain.port.ProductDeletionPort;
import com.erppos.backend.erp.catalog.domain.port.ProductDeletionPort.Review;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction;
import com.erppos.backend.erp.security.application.sensitive.SensitiveActionVerifier;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveAction.Operation.PRODUCT_DELETED;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@Service
@PreAuthorize("hasRole('ADMIN')")
public class ProductDeletionService {
    private final ProductDeletionPort products;
    private final SensitiveActionVerifier verifier;

    public ProductDeletionService(ProductDeletionPort products, SensitiveActionVerifier verifier) {
        this.products = products;
        this.verifier = verifier;
    }

    public Review review(long id) {
        return verifier.read(true, actor -> products.review(id, false));
    }

    public record Deleted(long productId, UUID actionId) {}

    public Deleted delete(long id, UUID actionId, String revision, String password) {
        if (revision == null) throw reject(428,"PRODUCT_REVISION_REQUIRED");
        if (!revision.matches("[a-f0-9]{64}")) throw reject(400,"INVALID_PRODUCT_REVISION");
        var action = new SensitiveAction(actionId, PRODUCT_DELETED, Long.toString(id));
        return verifier.execute(action, password, check -> {
            var current = products.review(id, true);
            if (current.id()!=id || !current.revision().equals(revision)) throw reject(412,"PRODUCT_CHANGED");
            if (!current.eligible()) throw reject(409,"PRODUCT_HAS_DEPENDENCIES");
            check.beforeWrite();
            products.remove(id);
            return new SensitiveAction.Effect<>(new Deleted(id,actionId),1,null,null,null,null,id);
        });
    }
}

package com.erppos.backend.erp.admin.cleanup.application.usecase;

public interface ProductCleanupPreviewUseCase {

    record Review(ProductCleanupPreviewResult result, String revision) {}
    Review preview(ProductCleanupPreviewCommand command);
}

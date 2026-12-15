package com.erppos.backend.erp.admin.cleanup.application.usecase;

public interface ProductCleanupExecuteUseCase {

    ProductCleanupExecuteResult execute(ProductCleanupExecuteCommand command, java.util.UUID id, String revision, String password);
}

-- Per-branch retail operations: nullable branchId (NULL = company level, existing rows untouched).
-- MySQL 8 adds a nullable column instantly; the index is built online.
ALTER TABLE `grocery_sale_invoices` ADD COLUMN `branchId` VARCHAR(191) NULL, ADD INDEX `grocery_sale_invoices_companyId_branchId_idx` (`companyId`, `branchId`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `grocery_purchase_invoices` ADD COLUMN `branchId` VARCHAR(191) NULL, ADD INDEX `grocery_purchase_invoices_companyId_branchId_idx` (`companyId`, `branchId`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `grocery_operating_expenses` ADD COLUMN `branchId` VARCHAR(191) NULL, ADD INDEX `grocery_operating_expenses_companyId_branchId_idx` (`companyId`, `branchId`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `grocery_deposit_receipts` ADD COLUMN `branchId` VARCHAR(191) NULL, ADD INDEX `grocery_deposit_receipts_companyId_branchId_idx` (`companyId`, `branchId`), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE `grocery_purchase_settlements` ADD COLUMN `branchId` VARCHAR(191) NULL, ADD INDEX `grocery_purchase_settlements_companyId_branchId_idx` (`companyId`, `branchId`), ALGORITHM=INPLACE, LOCK=NONE;

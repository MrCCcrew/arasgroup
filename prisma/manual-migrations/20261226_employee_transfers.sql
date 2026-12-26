-- Employee moves between companies. Additive: no existing table changes.
CREATE TABLE IF NOT EXISTS `employee_transfers` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `fromCompanyId` VARCHAR(191) NOT NULL,
  `toCompanyId` VARCHAR(191) NOT NULL,
  `date` DATE NOT NULL,
  `serviceMode` VARCHAR(191) NOT NULL,
  `baseSalary` DECIMAL(18, 3) NULL,
  `reason` TEXT NULL,
  `createdById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `employee_transfers_employeeId_idx`(`employeeId`),
  INDEX `employee_transfers_fromCompanyId_idx`(`fromCompanyId`),
  INDEX `employee_transfers_toCompanyId_idx`(`toCompanyId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `employee_transfers_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `employee_transfers_fromCompanyId_fkey` FOREIGN KEY (`fromCompanyId`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `employee_transfers_toCompanyId_fkey` FOREIGN KEY (`toCompanyId`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

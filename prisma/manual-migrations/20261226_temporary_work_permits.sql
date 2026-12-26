-- Temporary work permits of workers sponsored outside the group. Additive: no existing table changes.
CREATE TABLE IF NOT EXISTS `temporary_work_permits` (
  `id` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `sponsorFileNumber` VARCHAR(191) NOT NULL,
  `durationMonths` INTEGER NOT NULL,
  `startDate` DATE NOT NULL,
  `endDate` DATE NOT NULL,
  `renewed` BOOLEAN NOT NULL DEFAULT false,
  `endedAt` DATE NULL,
  `notes` TEXT NULL,
  `createdById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `temporary_work_permits_companyId_endDate_idx`(`companyId`, `endDate`),
  INDEX `temporary_work_permits_employeeId_idx`(`employeeId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `temporary_work_permits_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `temporary_work_permits_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

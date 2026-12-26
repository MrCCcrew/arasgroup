ALTER TABLE `temporary_work_permits`
  ADD COLUMN `sponsorLicenseId` VARCHAR(191) NULL AFTER `sponsorFileNumber`,
  ADD COLUMN `workLicenseId` VARCHAR(191) NULL AFTER `sponsorLicenseId`,
  ADD INDEX `temporary_work_permits_sponsorLicenseId_idx`(`sponsorLicenseId`),
  ADD INDEX `temporary_work_permits_workLicenseId_idx`(`workLicenseId`),
  ADD CONSTRAINT `temporary_work_permits_sponsorLicenseId_fkey` FOREIGN KEY (`sponsorLicenseId`) REFERENCES `licenses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `temporary_work_permits_workLicenseId_fkey` FOREIGN KEY (`workLicenseId`) REFERENCES `licenses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

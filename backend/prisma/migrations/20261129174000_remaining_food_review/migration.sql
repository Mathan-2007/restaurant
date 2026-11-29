ALTER TABLE `RemainingFoodRecord`
  ADD COLUMN `reviewStatus` VARCHAR(16) NULL,
  ADD COLUMN `reviewedById` VARCHAR(191) NULL,
  ADD COLUMN `reviewedAt` DATETIME(3) NULL,
  ADD COLUMN `reviewReason` VARCHAR(500) NULL,
  ADD COLUMN `carryForward` DECIMAL(12, 3) NULL,
  ADD COLUMN `dispose` DECIMAL(12, 3) NULL,
  ADD INDEX `RemainingFoodRecord_shopId_createdAt_idx` (`shopId`, `createdAt`);

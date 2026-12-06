ALTER TABLE `KitchenTicket`
  ADD COLUMN `acknowledgedRevision` INTEGER NULL,
  ADD COLUMN `acknowledgedById` VARCHAR(191) NULL,
  ADD COLUMN `acknowledgedAt` DATETIME(3) NULL;

ALTER TABLE `RemainingFoodRecord`
  MODIFY COLUMN `menuItemId` VARCHAR(191) NULL,
  ADD COLUMN `taskId` VARCHAR(191) NULL,
  ADD COLUMN `nameSnapshot` VARCHAR(191) NULL,
  ADD COLUMN `unit` VARCHAR(20) NULL,
  ADD COLUMN `businessDate` VARCHAR(10) NULL;

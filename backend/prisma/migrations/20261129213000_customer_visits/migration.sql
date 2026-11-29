CREATE TABLE `CustomerVisit` (
  `id` VARCHAR(191) NOT NULL,
  `shopId` VARCHAR(191) NOT NULL,
  `visitNumber` VARCHAR(191) NOT NULL,
  `type` ENUM('DINE_IN', 'TAKEAWAY') NOT NULL,
  `status` ENUM('OPEN', 'CANCELLED') NOT NULL DEFAULT 'OPEN',
  `customerName` VARCHAR(100) NOT NULL,
  `customerPhone` VARCHAR(20) NOT NULL,
  `seatingReference` VARCHAR(80) NULL,
  `openedById` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CustomerVisit_visitNumber_key`(`visitNumber`),
  INDEX `CustomerVisit_shopId_status_updatedAt_idx`(`shopId`, `status`, `updatedAt`),
  INDEX `CustomerVisit_shopId_customerPhone_idx`(`shopId`, `customerPhone`),
  INDEX `CustomerVisit_shopId_customerName_idx`(`shopId`, `customerName`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustomerVisit_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `Shop`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CustomerVisit_openedById_fkey` FOREIGN KEY (`openedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `Order`
  ADD COLUMN `visitId` VARCHAR(191) NULL,
  ADD INDEX `Order_visitId_idx`(`visitId`),
  ADD CONSTRAINT `Order_visitId_fkey` FOREIGN KEY (`visitId`) REFERENCES `CustomerVisit`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

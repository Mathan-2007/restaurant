-- AlterTable
ALTER TABLE `InventoryItem` ADD COLUMN `stockValue` DECIMAL(18, 2) NULL;

-- AlterTable
ALTER TABLE `InventoryTransaction` ADD COLUMN `movementCost` DECIMAL(18, 2) NULL,
    ADD COLUMN `sourceId` VARCHAR(191) NULL,
    ADD COLUMN `sourceType` VARCHAR(40) NULL,
    ADD COLUMN `unitCost` DECIMAL(24, 9) NULL,
    ADD COLUMN `valueAfter` DECIMAL(18, 2) NULL;

-- AlterTable
ALTER TABLE `Order` ADD COLUMN `recognizedAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `AccountingJournal` (
    `id` VARCHAR(191) NOT NULL,
    `shopId` VARCHAR(191) NULL,
    `date` DATETIME(3) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `kind` VARCHAR(40) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,

    INDEX `AccountingJournal_shopId_date_idx`(`shopId`, `date`),
    INDEX `AccountingJournal_date_kind_idx`(`date`, `kind`),
    UNIQUE INDEX `AccountingJournal_kind_sourceId_key`(`kind`, `sourceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AccountingLine` (
    `id` VARCHAR(191) NOT NULL,
    `journalId` VARCHAR(191) NOT NULL,
    `account` VARCHAR(40) NOT NULL,
    `debit` DECIMAL(18, 2) NOT NULL,
    `credit` DECIMAL(18, 2) NOT NULL,

    INDEX `AccountingLine_journalId_idx`(`journalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SaleCostSnapshot` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `menuItemId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `sales` DECIMAL(18, 2) NOT NULL,
    `ingredientsCost` DECIMAL(18, 2) NULL,
    `recipeVersion` INTEGER NULL,
    `components` JSON NOT NULL,
    `missingReason` VARCHAR(191) NULL,

    UNIQUE INDEX `SaleCostSnapshot_orderItemId_key`(`orderItemId`),
    INDEX `SaleCostSnapshot_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SaleCostCorrection` (
    `id` VARCHAR(191) NOT NULL,
    `snapshotId` VARCHAR(191) NOT NULL,
    `adjustment` DECIMAL(18, 2) NOT NULL,
    `reason` VARCHAR(500) NOT NULL,
    `evidence` VARCHAR(500) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `SaleCostCorrection_snapshotId_key`(`snapshotId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SupplierSettlement` (
    `id` VARCHAR(191) NOT NULL,
    `purchaseId` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `method` VARCHAR(20) NOT NULL,
    `reference` VARCHAR(191) NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `recordedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `requestKey` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `SupplierSettlement_requestKey_key`(`requestKey`),
    INDEX `SupplierSettlement_purchaseId_recordedAt_idx`(`purchaseId`, `recordedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `InventoryTransaction_itemId_createdAt_idx` ON `InventoryTransaction`(`itemId`, `createdAt`);

-- CreateIndex
CREATE UNIQUE INDEX `InventoryTransaction_itemId_sourceType_sourceId_key` ON `InventoryTransaction`(`itemId`, `sourceType`, `sourceId`);

-- CreateIndex
CREATE INDEX `Order_shopId_recognizedAt_idx` ON `Order`(`shopId`, `recognizedAt`);

-- AddForeignKey
ALTER TABLE `AccountingLine` ADD CONSTRAINT `AccountingLine_journalId_fkey` FOREIGN KEY (`journalId`) REFERENCES `AccountingJournal`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleCostSnapshot` ADD CONSTRAINT `SaleCostSnapshot_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleCostCorrection` ADD CONSTRAINT `SaleCostCorrection_snapshotId_fkey` FOREIGN KEY (`snapshotId`) REFERENCES `SaleCostSnapshot`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SupplierSettlement` ADD CONSTRAINT `SupplierSettlement_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `Purchase`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE `AccountingLine` ADD CONSTRAINT `AccountingLine_one_side`
CHECK ((`debit` > 0 AND `credit` = 0) OR (`credit` > 0 AND `debit` = 0));

ALTER TABLE `InventoryItem` ADD CONSTRAINT `InventoryItem_nonnegative_value`
CHECK (`stockValue` IS NULL OR `stockValue` >= 0);

-- AlterTable
ALTER TABLE `Order` ADD COLUMN `confirmedTotal` DECIMAL(12, 2) NULL;

-- AlterTable
ALTER TABLE `Payment` ADD COLUMN `invoiceId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `ShopSettings` ADD COLUMN `upiId` VARCHAR(120) NULL,
    ADD COLUMN `upiMerchantName` VARCHAR(80) NULL;

-- CreateTable
CREATE TABLE `PaymentReference` (
    `id` VARCHAR(191) NOT NULL,
    `scope` VARCHAR(210) NOT NULL,
    `normalized` VARCHAR(191) NOT NULL,
    `paymentId` VARCHAR(191) NOT NULL,

    INDEX `PaymentReference_paymentId_idx`(`paymentId`),
    UNIQUE INDEX `PaymentReference_scope_normalized_key`(`scope`, `normalized`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Payment_orderId_status_idx` ON `Payment`(`orderId`, `status`);

-- AddForeignKey
ALTER TABLE `Payment` ADD CONSTRAINT `Payment_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `Invoice`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PaymentReference` ADD CONSTRAINT `PaymentReference_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `Payment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Link only unambiguous legacy invoices. Preserve every original payment and invoice.
UPDATE `Payment` p JOIN (
    SELECT MIN(id) AS invoiceId, orderId, shopId
    FROM `Invoice` GROUP BY orderId, shopId HAVING COUNT(*) = 1
) i ON i.orderId = p.orderId AND i.shopId = p.shopId
SET p.invoiceId = i.invoiceId;

-- Reserve historic references without dropping or modifying duplicate legacy records.
INSERT INTO `PaymentReference` (id, scope, normalized, paymentId)
SELECT SHA2(CONCAT(scope, ':', MIN(normalized)), 256), scope, MIN(normalized), MIN(paymentId)
FROM (
    SELECT IF(methodCode = 'UPI', 'UPI', CONCAT('CARD:', shopId)) AS scope,
        UPPER(REGEXP_REPLACE(TRIM(reference), '[[:space:]-]+', '')) AS normalized, id AS paymentId
    FROM `Payment`
    WHERE methodCode IN ('UPI', 'CARD') AND status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED') AND reference IS NOT NULL
    UNION ALL
    SELECT IF(s.methodCode = 'UPI', 'UPI', CONCAT('CARD:', p.shopId)) AS scope,
        UPPER(REGEXP_REPLACE(TRIM(s.reference), '[[:space:]-]+', '')) AS normalized, p.id AS paymentId
    FROM `SplitPayment` s JOIN `Payment` p ON p.id = s.paymentId
    WHERE s.methodCode IN ('UPI', 'CARD') AND p.status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED') AND s.reference IS NOT NULL
) existing_refs
WHERE normalized <> ''
GROUP BY scope, normalized;

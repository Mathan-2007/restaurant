ALTER TABLE `Payment`
    ADD COLUMN `verification` VARCHAR(191) NOT NULL DEFAULT 'LEGACY_UNKNOWN',
    ADD COLUMN `requestHash` CHAR(64) NULL,
    ADD COLUMN `changeAmount` DECIMAL(12, 2) NULL;

ALTER TABLE `Refund`
    ADD COLUMN `payoutMethod` VARCHAR(191) NULL,
    ADD COLUMN `payoutReference` VARCHAR(191) NULL,
    ADD COLUMN `reviewedAt` DATETIME(3) NULL,
    ADD COLUMN `idempotencyKey` VARCHAR(191) NULL,
    ADD UNIQUE INDEX `Refund_idempotencyKey_key` (`idempotencyKey`),
    ADD INDEX `Refund_paymentId_status_idx` (`paymentId`, `status`),
    ADD INDEX `Refund_shopId_status_reviewedAt_idx` (`shopId`, `status`, `reviewedAt`);

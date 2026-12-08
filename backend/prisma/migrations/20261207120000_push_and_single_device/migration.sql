-- AlterTable
ALTER TABLE `Session` ADD COLUMN `pushToken` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `PushDelivery` (
    `id` VARCHAR(191) NOT NULL,
    `eventId` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NOT NULL,
    `shopId` VARCHAR(191) NOT NULL,
    `resourceId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `ticketId` VARCHAR(191) NULL,
    `tokenHash` CHAR(64) NULL,
    `errorCode` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PushDelivery_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
    UNIQUE INDEX `PushDelivery_eventId_sessionId_key`(`eventId`, `sessionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `Session_pushToken_key` ON `Session`(`pushToken`);

-- AddForeignKey
ALTER TABLE `PushDelivery` ADD CONSTRAINT `PushDelivery_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `Session`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve the newest active mobile credential per account. Web sessions are unaffected.
UPDATE `Session` AS older
INNER JOIN `Session` AS newer
  ON newer.userId = older.userId
  AND newer.mobileAccessHash IS NOT NULL AND newer.revokedAt IS NULL
  AND (newer.createdAt > older.createdAt OR (newer.createdAt = older.createdAt AND newer.id > older.id))
SET older.revokedAt = CURRENT_TIMESTAMP(3)
WHERE older.mobileAccessHash IS NOT NULL AND older.revokedAt IS NULL;

-- The designated owner must already have a verified Google identity.
UPDATE `User` AS u
INNER JOIN `Role` AS r ON r.name = 'ADMIN'
SET u.roleId = r.id
WHERE u.email = 'mathan007.2007@gmail.com' AND u.googleEmailVerified = TRUE
  AND u.googleSubject IS NOT NULL AND u.status = 'ACTIVE' AND u.archivedAt IS NULL;

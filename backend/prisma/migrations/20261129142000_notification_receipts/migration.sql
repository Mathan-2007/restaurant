CREATE TABLE `NotificationReceipt` (
    `notificationId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `readAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`notificationId`, `userId`),
    INDEX `NotificationReceipt_userId_notificationId_idx` (`userId`, `notificationId`),
    CONSTRAINT `NotificationReceipt_notificationId_fkey` FOREIGN KEY (`notificationId`) REFERENCES `Notification` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `NotificationReceipt` (`notificationId`, `userId`, `readAt`)
SELECT `id`, `userId`, COALESCE(`readAt`, `createdAt`) FROM `Notification`
WHERE `userId` IS NOT NULL AND `read` = TRUE;

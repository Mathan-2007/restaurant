CREATE TABLE `ShiftAttendance` (
    `shiftId` VARCHAR(191) NOT NULL,
    `checkedInAt` DATETIME(3) NULL,
    `checkedOutAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`shiftId`),
    CONSTRAINT `ShiftAttendance_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `Shift`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `ShiftAttendance_chronology_check` CHECK (`checkedOutAt` IS NULL OR (`checkedInAt` IS NOT NULL AND `checkedOutAt` > `checkedInAt`))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

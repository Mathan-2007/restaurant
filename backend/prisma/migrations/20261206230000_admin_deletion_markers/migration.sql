-- Logical deletion preserves foreign keys and business history.
ALTER TABLE `Shop` ADD COLUMN `deletedAt` DATETIME(3) NULL;
ALTER TABLE `User` ADD COLUMN `deletedAt` DATETIME(3) NULL;

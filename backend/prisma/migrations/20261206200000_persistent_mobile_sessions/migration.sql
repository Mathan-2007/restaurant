ALTER TABLE `Session` ADD COLUMN `mobileAccessHash` VARCHAR(191) NULL;
CREATE UNIQUE INDEX `Session_mobileAccessHash_key` ON `Session`(`mobileAccessHash`);

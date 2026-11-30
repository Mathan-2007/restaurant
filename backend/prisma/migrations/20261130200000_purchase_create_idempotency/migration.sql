ALTER TABLE `Purchase`
  ADD COLUMN `requestKey` VARCHAR(191) NULL,
  ADD COLUMN `requestFingerprint` CHAR(64) NULL;

CREATE UNIQUE INDEX `Purchase_requestKey_key` ON `Purchase`(`requestKey`);

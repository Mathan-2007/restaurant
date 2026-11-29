ALTER TABLE `User`
  ADD COLUMN `googleSubject` VARCHAR(191) NULL,
  ADD COLUMN `googleEmailVerified` BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX `User_googleSubject_key` ON `User`(`googleSubject`);

-- Add configurable stock-check item lists to task assignments and reusable templates.
ALTER TABLE `TaskTemplate` ADD COLUMN `stockItems` JSON NULL;
ALTER TABLE `TaskAssignment` ADD COLUMN `stockItems` JSON NULL;

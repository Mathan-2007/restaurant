ALTER TABLE `Shop` ALTER COLUMN `isOpen` SET DEFAULT true;
UPDATE `Shop` SET `isOpen` = CASE WHEN `active` = true AND `archivedAt` IS NULL THEN true ELSE false END;

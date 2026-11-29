-- Preserve historical print records while distinguishing acknowledgments from the current bridge contract.
ALTER TABLE `PrintJob` ADD COLUMN `bridgeAcknowledgedAt` DATETIME(3) NULL;

ALTER TABLE `OrderItem`
    ADD COLUMN `preparationStatus` ENUM('PENDING', 'PREPARING', 'READY') NOT NULL DEFAULT 'PENDING';

UPDATE `OrderItem` AS item
JOIN `Order` AS parent ON parent.`id` = item.`orderId`
SET item.`preparationStatus` = CASE
    WHEN parent.`status` IN ('READY', 'SERVED', 'PAID', 'COMPLETED') THEN 'READY'
    WHEN parent.`status` IN ('PREPARING', 'PARTIALLY_READY') THEN 'PREPARING'
    ELSE 'PENDING'
END;

ALTER TABLE `KitchenTicketItem`
    ADD COLUMN `orderItemId` VARCHAR(191) NULL,
    ADD COLUMN `instructions` VARCHAR(191) NULL,
    ADD COLUMN `previousQuantity` INTEGER NULL,
    ADD COLUMN `previousInstructions` VARCHAR(191) NULL;

ALTER TABLE `OrderItem` MODIFY COLUMN `instructions` VARCHAR(300) NULL;
ALTER TABLE `KitchenTicketItem`
    MODIFY COLUMN `instructions` VARCHAR(300) NULL,
    MODIFY COLUMN `previousInstructions` VARCHAR(300) NULL;

ALTER TABLE `PrintJob`
    MODIFY COLUMN `status` ENUM('PENDING', 'PRINTED', 'FAILED', 'CANCELLED', 'SIMULATED') NOT NULL DEFAULT 'PENDING';

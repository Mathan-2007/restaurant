-- Additive indexes based on DinePilot query access patterns. No rows or columns are changed.
CREATE INDEX `idx_order_shop_created` ON `Order` (`shopId`, `createdAt`);
CREATE INDEX `idx_task_shop_schedule` ON `TaskAssignment` (`shopId`, `scheduledStart`, `scheduledEnd`);
CREATE INDEX `idx_task_service_due` ON `TaskAssignment` (`operationalType`, `status`, `scheduledEnd`);
CREATE INDEX `idx_schedule_due` ON `TaskSchedule` (`active`, `nextOccurrenceAt`, `startsAt`);
CREATE INDEX `idx_print_pending` ON `PrintJob` (`status`, `createdAt`);
CREATE INDEX `idx_taskmember_user_assignment` ON `TaskAssignmentMember` (`userId`, `assignmentId`);
CREATE INDEX `idx_shift_shop_user_start` ON `Shift` (`shopId`, `userId`, `startsAt`);
CREATE INDEX `idx_audit_actor_shop_created` ON `AuditLog` (`actorId`, `shopId`, `createdAt`);
CREATE INDEX `idx_notification_shop_type` ON `Notification` (`shopId`, `type`);
CREATE INDEX `idx_category_shop_active_sort` ON `MenuCategory` (`shopId`, `active`, `sortOrder`);
CREATE INDEX `idx_menu_category_active_sort` ON `MenuItem` (`categoryId`, `active`, `sortOrder`);
CREATE INDEX `idx_orderhistory_status_date` ON `OrderStatusHistory` (`orderId`, `status`, `createdAt`);

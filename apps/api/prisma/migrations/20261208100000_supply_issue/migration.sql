-- Issuing supplies to an activity, barangay or team; resources planned for each activity.
ALTER TABLE `SupplyMovement`
    ADD COLUMN `activityId` INTEGER NULL,
    ADD COLUMN `issuedTo` VARCHAR(160) NULL;
CREATE INDEX `SupplyMovement_activityId_idx` ON `SupplyMovement`(`activityId`);

ALTER TABLE `VaccinationActivity`
    ADD COLUMN `planStaff` JSON NULL,
    ADD COLUMN `planSupplies` JSON NULL,
    ADD COLUMN `equipment` VARCHAR(500) NULL;

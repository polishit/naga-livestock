-- Geotag photos on farms, owner farm registrations, field visits, services and vaccination activities
ALTER TABLE `Farm` ADD COLUMN `photoKeys` JSON NULL;
ALTER TABLE `FarmRegistration` ADD COLUMN `photoKeys` JSON NULL;
ALTER TABLE `FarmVisit` ADD COLUMN `photoKeys` JSON NULL;
ALTER TABLE `Vaccination` ADD COLUMN `photoKeys` JSON NULL;
ALTER TABLE `VaccinationActivity` ADD COLUMN `photoKeys` JSON NULL;

CREATE TABLE `GeoPhoto` (
    `key` VARCHAR(191) NOT NULL,
    `lat` DOUBLE NULL,
    `lng` DOUBLE NULL,
    `accuracyM` INTEGER NULL,
    `takenAt` DATETIME(3) NULL,
    `source` VARCHAR(12) NOT NULL,
    `context` VARCHAR(160) NULL,
    `farmId` INTEGER NULL,
    `distanceM` INTEGER NULL,
    `uploadedBy` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `GeoPhoto_farmId_idx`(`farmId`),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

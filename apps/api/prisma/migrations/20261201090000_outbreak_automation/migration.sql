-- Owners' "How are your animals?" answers inside monitoring zones
CREATE TABLE `ZoneCheck` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `zoneId` INTEGER NOT NULL,
    `farmId` INTEGER NOT NULL,
    `ownerId` INTEGER NOT NULL,
    `status` VARCHAR(10) NOT NULL,
    `reportId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ZoneCheck_zoneId_idx`(`zoneId`),
    INDEX `ZoneCheck_farmId_idx`(`farmId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

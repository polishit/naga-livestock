-- Logistics: supplies in stock, their deliveries (lots) and every stock change.
CREATE TABLE `SupplyItem` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `category` VARCHAR(20) NOT NULL,
    `unit` VARCHAR(20) NOT NULL,
    `perHead` DOUBLE NOT NULL DEFAULT 1,
    `serviceType` VARCHAR(20) NULL,
    `productName` VARCHAR(120) NULL,
    `reorderLevel` INTEGER NOT NULL DEFAULT 0,
    `remarks` VARCHAR(300) NULL,
    `archived` BOOLEAN NOT NULL DEFAULT false,
    `createdBy` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `SupplyItem_code_key`(`code`),
    INDEX `SupplyItem_archived_idx`(`archived`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SupplyLot` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `itemId` INTEGER NOT NULL,
    `lotNo` VARCHAR(60) NULL,
    `received` DOUBLE NOT NULL,
    `remaining` DOUBLE NOT NULL,
    `expiry` DATE NULL,
    `receivedAt` DATE NOT NULL,
    `source` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `SupplyLot_itemId_idx`(`itemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SupplyMovement` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `itemId` INTEGER NOT NULL,
    `lotId` INTEGER NULL,
    `type` VARCHAR(12) NOT NULL,
    `quantity` DOUBLE NOT NULL,
    `date` DATE NOT NULL,
    `vaccinationId` INTEGER NULL,
    `note` VARCHAR(300) NULL,
    `createdBy` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `SupplyMovement_itemId_idx`(`itemId`),
    INDEX `SupplyMovement_vaccinationId_idx`(`vaccinationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `SupplyLot` ADD CONSTRAINT `SupplyLot_itemId_fkey` FOREIGN KEY (`itemId`) REFERENCES `SupplyItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `SupplyMovement` ADD CONSTRAINT `SupplyMovement_itemId_fkey` FOREIGN KEY (`itemId`) REFERENCES `SupplyItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `SupplyMovement` ADD CONSTRAINT `SupplyMovement_lotId_fkey` FOREIGN KEY (`lotId`) REFERENCES `SupplyLot`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

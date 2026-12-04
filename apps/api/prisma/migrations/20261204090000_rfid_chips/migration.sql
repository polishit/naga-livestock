-- RFID chips (ISO 11784/11785) and which animal had each chip.
CREATE TABLE `RfidChip` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `number` VARCHAR(15) NOT NULL,
    `kind` VARCHAR(12) NOT NULL DEFAULT 'EAR_TAG',
    `status` VARCHAR(12) NOT NULL DEFAULT 'AVAILABLE',
    `animalId` INTEGER NULL,
    `batch` VARCHAR(60) NULL,
    `receivedAt` DATE NULL,
    `remarks` VARCHAR(300) NULL,
    `createdBy` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `RfidChip_number_key`(`number`),
    UNIQUE INDEX `RfidChip_animalId_key`(`animalId`),
    INDEX `RfidChip_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ChipAssignment` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `chipId` INTEGER NOT NULL,
    `animalId` INTEGER NOT NULL,
    `attachedAt` DATE NOT NULL,
    `attachedBy` VARCHAR(120) NULL,
    `removedAt` DATE NULL,
    `removedBy` VARCHAR(120) NULL,
    `removeReason` VARCHAR(20) NULL,
    `remarks` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `ChipAssignment_chipId_idx`(`chipId`),
    INDEX `ChipAssignment_animalId_idx`(`animalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `RfidChip` ADD CONSTRAINT `RfidChip_animalId_fkey` FOREIGN KEY (`animalId`) REFERENCES `Animal`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `ChipAssignment` ADD CONSTRAINT `ChipAssignment_chipId_fkey` FOREIGN KEY (`chipId`) REFERENCES `RfidChip`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `ChipAssignment` ADD CONSTRAINT `ChipAssignment_animalId_fkey` FOREIGN KEY (`animalId`) REFERENCES `Animal`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

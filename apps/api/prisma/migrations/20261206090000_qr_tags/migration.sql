-- QR ear tags printed by the office, and animals owners register by scanning a blank tag.
CREATE TABLE `QrTag` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'AVAILABLE',
    `animalId` INTEGER NULL,
    `batch` VARCHAR(60) NULL,
    `usedAt` DATETIME(3) NULL,
    `voidReason` VARCHAR(200) NULL,
    `createdBy` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `QrTag_code_key`(`code`),
    INDEX `QrTag_status_idx`(`status`),
    INDEX `QrTag_animalId_idx`(`animalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AnimalClaim` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `ownerId` INTEGER NOT NULL,
    `farmId` INTEGER NOT NULL,
    `tagCode` VARCHAR(20) NOT NULL,
    `species` VARCHAR(40) NOT NULL,
    `sex` VARCHAR(10) NOT NULL,
    `breed` VARCHAR(80) NULL,
    `estimatedAge` VARCHAR(40) NULL,
    `markings` VARCHAR(200) NULL,
    `photoKeys` JSON NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    `reason` VARCHAR(300) NULL,
    `animalId` INTEGER NULL,
    `reviewedBy` VARCHAR(120) NULL,
    `reviewedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `AnimalClaim_code_key`(`code`),
    INDEX `AnimalClaim_status_idx`(`status`),
    INDEX `AnimalClaim_ownerId_idx`(`ownerId`),
    INDEX `AnimalClaim_tagCode_idx`(`tagCode`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

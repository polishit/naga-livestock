-- Scan log, field audits, and when each tagged animal was last seen.
ALTER TABLE `Animal` ADD COLUMN `lastSeenAt` DATETIME(3) NULL;

-- Last seen = its latest service record, or when it was registered.
UPDATE `Animal` a
LEFT JOIN (
    SELECT `animalId`, MAX(`date`) AS d FROM `Vaccination`
    WHERE `animalId` IS NOT NULL AND `voidedAt` IS NULL
    GROUP BY `animalId`
) v ON v.`animalId` = a.`id`
SET a.`lastSeenAt` = GREATEST(a.`createdAt`, COALESCE(v.d, a.`createdAt`));

CREATE TABLE `ScanEvent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(60) NOT NULL,
    `found` VARCHAR(10) NOT NULL,
    `animalId` INTEGER NULL,
    `ownerId` INTEGER NULL,
    `purpose` VARCHAR(12) NOT NULL DEFAULT 'LOOKUP',
    `place` VARCHAR(120) NULL,
    `lat` DOUBLE NULL,
    `lng` DOUBLE NULL,
    `auditId` INTEGER NULL,
    `alert` VARCHAR(300) NULL,
    `byName` VARCHAR(120) NULL,
    `byUserId` INTEGER NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `ScanEvent_animalId_at_idx`(`animalId`, `at`),
    INDEX `ScanEvent_at_idx`(`at`),
    INDEX `ScanEvent_auditId_idx`(`auditId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `FieldAudit` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `farmId` INTEGER NOT NULL,
    `status` VARCHAR(8) NOT NULL DEFAULT 'OPEN',
    `expected` JSON NOT NULL,
    `found` JSON NOT NULL,
    `others` JSON NOT NULL,
    `notFound` JSON NULL,
    `note` VARCHAR(500) NULL,
    `startedBy` VARCHAR(120) NULL,
    `finishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `FieldAudit_code_key`(`code`),
    INDEX `FieldAudit_farmId_idx`(`farmId`),
    INDEX `FieldAudit_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

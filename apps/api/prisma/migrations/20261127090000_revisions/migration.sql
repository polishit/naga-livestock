-- "Other" veterinary service: the particular service given
ALTER TABLE `Vaccination` ADD COLUMN `serviceOther` VARCHAR(120) NULL;

-- More details on announcements
ALTER TABLE `Announcement`
    ADD COLUMN `category` VARCHAR(30) NOT NULL DEFAULT 'GENERAL',
    ADD COLUMN `eventDate` DATE NULL,
    ADD COLUMN `eventTime` VARCHAR(60) NULL,
    ADD COLUMN `venue` VARCHAR(160) NULL,
    ADD COLUMN `species` JSON NULL,
    ADD COLUMN `requirements` VARCHAR(500) NULL,
    ADD COLUMN `contactPerson` VARCHAR(120) NULL,
    ADD COLUMN `contactNumber` VARCHAR(40) NULL,
    ADD COLUMN `validUntil` DATE NULL;

-- Uploaded files kept in the database (for hosting without a lasting disk, e.g. Vercel)
CREATE TABLE `StoredFile` (
    `key` VARCHAR(191) NOT NULL,
    `contentType` VARCHAR(100) NOT NULL,
    `size` INTEGER NOT NULL,
    `data` MEDIUMBLOB NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

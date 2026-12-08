-- Service Catalog, and the new request steps (Approved, Ongoing, Cancelled; owner confirmation).
ALTER TABLE `ServiceRequest`
    ADD COLUMN `offeringId` INTEGER NULL,
    ADD COLUMN `ownerConfirmedAt` DATETIME(3) NULL,
    ADD COLUMN `rescheduleCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `cancelledBy` VARCHAR(120) NULL,
    ADD COLUMN `startedAt` DATETIME(3) NULL,
    ADD COLUMN `completedAt` DATETIME(3) NULL;

CREATE TABLE `ServiceOffering` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `serviceType` VARCHAR(20) NOT NULL,
    `description` VARCHAR(500) NULL,
    `requirements` VARCHAR(800) NULL,
    `fee` DOUBLE NOT NULL DEFAULT 0,
    `species` JSON NULL,
    `supplyItemIds` JSON NULL,
    `ownerCanRequest` BOOLEAN NOT NULL DEFAULT true,
    `available` BOOLEAN NOT NULL DEFAULT true,
    `unavailableReason` VARCHAR(200) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `archived` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `ServiceOffering_code_key`(`code`),
    INDEX `ServiceOffering_archived_idx`(`archived`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- The office's usual services, so the catalog is ready on every database (edit them in the app).
INSERT INTO `ServiceOffering` (`code`, `name`, `serviceType`, `description`, `requirements`, `fee`, `species`, `supplyItemIds`, `sortOrder`, `updatedAt`) VALUES
('SVC-0001', 'Deworming', 'DEWORMING', 'Deworming of livestock at the farm or during a drive.', 'Pen or tie the animals before the team arrives. Have the head count ready.', 0, JSON_ARRAY(), JSON_ARRAY(), 1, CURRENT_TIMESTAMP(3)),
('SVC-0002', 'Vaccination', 'VACCINATION', 'Vaccination against common livestock diseases (e.g. hemorrhagic septicemia, hog cholera).', 'Animals must be healthy (no fever). Pen or tie them. Bring the previous vaccination card if any.', 0, JSON_ARRAY(), JSON_ARRAY(), 2, CURRENT_TIMESTAMP(3)),
('SVC-0003', 'Veterinary Check-up', 'CHECKUP', 'A veterinarian checks sick or weak animals.', 'Describe the signs in the note. Keep the sick animal apart from the others.', 0, JSON_ARRAY(), JSON_ARRAY(), 3, CURRENT_TIMESTAMP(3)),
('SVC-0004', 'Pregnancy Diagnosis', 'PREGNANCY_DIAGNOSIS', 'Checks if a cow or carabao is pregnant.', 'At least 60 days after breeding. Tie the animal in a shaded area.', 0, JSON_ARRAY('Cattle', 'Carabao'), JSON_ARRAY(), 4, CURRENT_TIMESTAMP(3)),
('SVC-0005', 'Artificial Insemination', 'INSEMINATION', 'Artificial insemination of cattle and carabao in heat.', 'Request on the day the animal shows signs of heat. Tie the animal.', 0, JSON_ARRAY('Cattle', 'Carabao'), JSON_ARRAY(), 5, CURRENT_TIMESTAMP(3)),
('SVC-0006', 'Treatment', 'TREATMENT', 'Treatment of wounds and common illnesses.', 'Describe the problem in the note. Keep the animal apart.', 0, JSON_ARRAY(), JSON_ARRAY(), 6, CURRENT_TIMESTAMP(3)),
('SVC-0007', 'Other Field Service', 'OTHER', 'Castration, hoof trimming, and other field services.', 'Say what is needed in the note.', 0, JSON_ARRAY(), JSON_ARRAY(), 7, CURRENT_TIMESTAMP(3));

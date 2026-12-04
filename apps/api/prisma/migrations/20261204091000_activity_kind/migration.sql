-- What a scheduled activity is for: vaccination, deworming, RFID chipping or other.
ALTER TABLE `VaccinationActivity` ADD COLUMN `kind` VARCHAR(20) NOT NULL DEFAULT 'VACCINATION';

-- QR ear tags are no longer used: the RFID chip is each animal's ID. Owners add animals through
-- head counts, and the office registers individual animals when it chips them.
DROP TABLE IF EXISTS `AnimalClaim`;
DROP TABLE IF EXISTS `QrTag`;
-- Owner-reported vaccinations had no screen left in the system or the owner app.
DROP TABLE IF EXISTS `OwnerVaccination`;

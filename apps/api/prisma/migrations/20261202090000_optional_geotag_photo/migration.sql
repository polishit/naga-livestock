-- Geotag photos become optional (the office can require them again in Settings).
UPDATE `Setting` SET `value` = 'false' WHERE `key` = 'requireGeoPhoto';

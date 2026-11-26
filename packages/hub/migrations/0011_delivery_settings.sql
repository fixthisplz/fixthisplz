-- The queue, e-mail and webhook values are "delivery" settings now: "notifications" names the in-hub bell.
UPDATE `settings` SET `key` = 'delivery.' || substr(`key`, length('notifications.') + 1) WHERE `key` LIKE 'notifications.%';

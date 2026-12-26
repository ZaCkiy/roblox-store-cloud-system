-- Force one initial Discord listing refresh using the current complete-name-and-stock format.
DELETE FROM settings WHERE key='limited_listing_last_published_at';

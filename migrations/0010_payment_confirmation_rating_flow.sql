-- Buyer confirmation, asynchronous rating moderation, and close validation.
ALTER TABLE storefront_tickets
  ADD COLUMN payment_confirmation_status TEXT NOT NULL DEFAULT 'pending'
  CHECK(payment_confirmation_status IN ('pending','payment_confirmed','accepted','rejected'));

ALTER TABLE storefront_tickets
  ADD COLUMN buyer_payment_confirmed_at TEXT;

ALTER TABLE storefront_reviews
  ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending_verification'
  CHECK(review_status IN ('pending_verification','ready_to_publish','publishing','published','failed','rejected'));

ALTER TABLE storefront_reviews
  ADD COLUMN review_status_updated_at TEXT NOT NULL DEFAULT '';

UPDATE storefront_reviews
SET review_status_updated_at=CURRENT_TIMESTAMP;

UPDATE storefront_reviews
SET review_status='published'
WHERE published_message_id<>'';

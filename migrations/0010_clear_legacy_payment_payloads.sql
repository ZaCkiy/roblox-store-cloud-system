-- Remove payment settings and embedded image payloads left by legacy storefront flows.
DELETE FROM settings
WHERE key LIKE 'payment_%'
   OR key LIKE 'qris_%'
   OR key LIKE 'ticket_%';

DELETE FROM payment_methods;
DELETE FROM text_templates
WHERE template_key IN ('payment_prompt','payment_success','payment_failed');

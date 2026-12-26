-- Clear legacy ticket and payment records that are no longer used by DC STORE.
PRAGMA foreign_keys = ON;

DELETE FROM storefront_tickets;
DELETE FROM purchase_orders;
DELETE FROM ticket_form_drafts;
DELETE FROM payment_methods;

-- Remove ticket/payment-specific settings and payment prompt templates only.
DELETE FROM settings
WHERE key LIKE 'ticket_%'
   OR key LIKE 'payment_%'
   OR key LIKE 'qris_%'
   OR key IN ('admin_claim_channel_id','buyer_list_channel_id','review_channel_id','payment_instructions',
              'payment_methods_intro','payment_after_text','payment_store_image','payment_bank_image',
              'qris_text','qris_image');

DELETE FROM text_templates
WHERE template_key IN ('payment_prompt','payment_success','payment_failed');

-- Preserve the original manual per-Robux quote flow for tickets created before V2.
-- New V2 tickets always receive a ticket_config_snapshots row and keep their snapshot pricing mode.
UPDATE storefront_tickets
SET pricing_mode='admin_per_unit',
    updated_at=CURRENT_TIMESTAMP
WHERE ticket_type='robux'
  AND (service_slug='robux_visend' OR service_slug='')
  AND NOT EXISTS (
    SELECT 1
    FROM ticket_config_snapshots
    WHERE ticket_config_snapshots.ticket_id=storefront_tickets.id
  );

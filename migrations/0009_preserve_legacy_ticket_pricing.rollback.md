# Rollback Strategy — `0009_preserve_legacy_ticket_pricing.sql`

This migration only changes the pricing mode stored on pre-V2 Robux tickets that do not have a configuration snapshot.

If a rollback is required before V2 tickets are created, the previous migration's value can be restored for those legacy tickets:

```sql
UPDATE storefront_tickets
SET pricing_mode='auto_per_unit',
    updated_at=CURRENT_TIMESTAMP
WHERE ticket_type='robux'
  AND (service_slug='robux_visend' OR service_slug='')
  AND NOT EXISTS (
    SELECT 1
    FROM ticket_config_snapshots
    WHERE ticket_config_snapshots.ticket_id=storefront_tickets.id
  );
```

Do not run this rollback after V2 tickets have been created. V2 tickets are protected by their immutable snapshots and are not modified by the forward migration.

-- Additive candidate DDL, explicit migration owner only. Never applied at startup.
CREATE TABLE jnp_fence.listing_progress (
  ticket_id uuid PRIMARY KEY REFERENCES jnp_fence.tickets(ticket_id),
  market_ticket_id uuid NOT NULL UNIQUE,
  close_ack boolean NOT NULL DEFAULT false
);
CREATE FUNCTION jnp_fence.listing_progress_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ticket_id IS DISTINCT FROM OLD.ticket_id OR NEW.market_ticket_id IS DISTINCT FROM OLD.market_ticket_id
    OR (OLD.close_ack AND NOT NEW.close_ack) THEN RAISE EXCEPTION 'Original listing progress is immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER listing_progress_guard BEFORE UPDATE ON jnp_fence.listing_progress FOR EACH ROW EXECUTE FUNCTION jnp_fence.listing_progress_guard();
CREATE TRIGGER listing_progress_retained BEFORE DELETE OR TRUNCATE ON jnp_fence.listing_progress FOR EACH STATEMENT EXECUTE FUNCTION jnp_fence.retain();
REVOKE ALL ON jnp_fence.listing_progress FROM PUBLIC;
REVOKE ALL ON FUNCTION jnp_fence.listing_progress_guard() FROM PUBLIC;
CREATE FUNCTION jnp_fence.listing_settlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.scope->>'domain'='MARKETPLACE_LISTING' AND NEW.state='ROLLBACK_CONFIRMED'
    AND EXISTS(SELECT 1 FROM jnp_fence.listing_progress WHERE ticket_id=NEW.ticket_id AND close_ack) THEN
    RAISE EXCEPTION 'Known listing closure cannot become rollback' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER listing_settlement_guard BEFORE UPDATE ON jnp_fence.tickets FOR EACH ROW EXECUTE FUNCTION jnp_fence.listing_settlement_guard();
REVOKE ALL ON FUNCTION jnp_fence.listing_settlement_guard() FROM PUBLIC;

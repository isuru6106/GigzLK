package lk.gigzlk.operations.replacement;

import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** Application owns binding offers; Contract owns assignment IDs and revisions. No live adapter. */
@Component
public class ReplacementTransport {
  public record Offer(
      UUID offerId,
      UUID workflowId,
      UUID originalAssignmentId,
      UUID candidateId,
      Instant startsAt,
      Instant endsAt,
      Instant expiresAt) {}

  public record OfferReceipt(Offer offer, UUID applicationOfferId) {}

  public record Handoff(
      UUID operationId,
      UUID workflowId,
      UUID originalAssignmentId,
      UUID applicationOfferId,
      UUID candidateId,
      Instant startsAt,
      Instant endsAt) {}

  public record HandoffReceipt(
      Handoff handoff,
      String outcome,
      UUID replacementAssignmentId,
      long contractRevision,
      boolean finalNoAssignment) {}

  public OfferReceipt submitOffer(Offer offer) {
    throw new Unavailable();
  }

  public OfferReceipt lookupOffer(Offer offer) {
    throw new Unavailable();
  }

  public HandoffReceipt submitHandoff(Handoff handoff) {
    throw new Unavailable();
  }

  public HandoffReceipt lookupHandoff(Handoff handoff) {
    throw new Unavailable();
  }

  public static class Unavailable extends RuntimeException {}
}

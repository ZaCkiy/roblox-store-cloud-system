export function canBuyerSubmitRating(ticket) {
  return Boolean(ticket)
    && ["proof_submitted", "completed"].includes(ticket.status)
    && ["payment_confirmed", "accepted"].includes(ticket.payment_confirmation_status);
}

export function canOwnerDecidePayment(ticket) {
  return Boolean(ticket)
    && ticket.status === "proof_submitted"
    && ticket.payment_confirmation_status === "payment_confirmed";
}

export function needsPublishedReviewBeforeClose(ticket) {
  return Boolean(ticket)
    && ticket.status === "completed"
    && ticket.payment_confirmation_status === "accepted";
}

export function canCloseTicket(ticket, review) {
  if (!ticket) return false;
  if (ticket.status === "cancelled") return true;
  if (ticket.status !== "completed") return false;
  if (!needsPublishedReviewBeforeClose(ticket)) return true;
  return Boolean(review)
    && review.review_status === "published"
    && Boolean(review.published_message_id);
}

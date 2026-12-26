import test from "node:test";
import assert from "node:assert/strict";

import {
  canBuyerSubmitRating,
  canOwnerDecidePayment,
  needsPublishedReviewBeforeClose,
  canCloseTicket
} from "../src/rating-flow.js";

const confirmed = {
  status: "proof_submitted",
  payment_confirmation_status: "payment_confirmed",
  buyer_payment_confirmed_at: "2026-12-25 10:00:00"
};

test("Buyer can submit rating after payment confirmation while Owner verification is pending", () => {
  assert.equal(canBuyerSubmitRating(confirmed), true);
  assert.equal(canOwnerDecidePayment(confirmed), true);
});

test("Buyer cannot rate before confirming payment or after Owner rejection", () => {
  assert.equal(canBuyerSubmitRating({ ...confirmed, payment_confirmation_status: "pending" }), false);
  assert.equal(canBuyerSubmitRating({ ...confirmed, status: "cancelled", payment_confirmation_status: "rejected" }), false);
});

test("Owner cannot decide payment before Buyer confirmation", () => {
  assert.equal(canOwnerDecidePayment({ ...confirmed, payment_confirmation_status: "pending" }), false);
  assert.equal(canOwnerDecidePayment({ ...confirmed, status: "completed" }), false);
});

test("Rating remains available if Owner accepted before Buyer submitted feedback", () => {
  assert.equal(canBuyerSubmitRating({
    ...confirmed,
    status: "completed",
    payment_confirmation_status: "accepted"
  }), true);
});

test("Accepted new payment requires a published Review before Close", () => {
  const accepted = { ...confirmed, status: "completed", payment_confirmation_status: "accepted" };
  assert.equal(needsPublishedReviewBeforeClose(accepted), true);
  assert.equal(canCloseTicket(accepted, null), false);
  assert.equal(canCloseTicket(accepted, { review_status: "ready_to_publish", published_message_id: "" }), false);
  assert.equal(canCloseTicket(accepted, { review_status: "published", published_message_id: "123456789012345678" }), true);
});

test("Rejected payment can Close without a Review publication", () => {
  const rejected = { ...confirmed, status: "cancelled", payment_confirmation_status: "rejected" };
  assert.equal(needsPublishedReviewBeforeClose(rejected), false);
  assert.equal(canCloseTicket(rejected, null), true);
});

test("Legacy completed tickets remain closable without new Rating metadata", () => {
  const legacy = { status: "completed", payment_confirmation_status: "pending" };
  assert.equal(needsPublishedReviewBeforeClose(legacy), false);
  assert.equal(canCloseTicket(legacy, null), true);
});

test("Unverified tickets cannot be closed by the Admin", () => {
  assert.equal(canCloseTicket({ ...confirmed, status: "proof_submitted" }, null), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import { calculateRateLimitBackoff } from "../src/rolimons.js";

test("Rolimons 429 backoff starts at five minutes",()=>{
  assert.equal(calculateRateLimitBackoff(1),5*60*1000);
});

test("Rolimons 429 backoff grows exponentially",()=>{
  assert.equal(calculateRateLimitBackoff(2),10*60*1000);
  assert.equal(calculateRateLimitBackoff(3),20*60*1000);
});

test("Rolimons 429 backoff is capped at one hour",()=>{
  assert.equal(calculateRateLimitBackoff(8),60*60*1000);
  assert.equal(calculateRateLimitBackoff(12),60*60*1000);
});

test("Retry-After always takes precedence when longer",()=>{
  assert.equal(calculateRateLimitBackoff(1,12*60*1000),12*60*1000);
});

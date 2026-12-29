import test from "node:test";
import assert from "node:assert/strict";
import { isAsleep, SLEEP_AFTER_MS } from "../sleep.js";

const HOUR = 60 * 60 * 1000;

test("asleep: idle for an hour or more, and only then", () => {
  assert.equal(SLEEP_AFTER_MS, HOUR);
  assert.equal(isAsleep({ status: "idle", since: 0 }, HOUR), true);
  assert.equal(isAsleep({ status: "idle", since: 0 }, HOUR - 1), false);
  assert.equal(isAsleep({ status: "idle", since: 1000 }, 5 * HOUR), true);
});

test("asleep: other states, an unknown time and no clock never sleep", () => {
  for (const status of ["working", "blocked", "done"]) assert.equal(isAsleep({ status, since: 0 }, 5 * HOUR), false);
  assert.equal(isAsleep({ status: "idle", since: null }, 5 * HOUR), false);
  assert.equal(isAsleep({ status: "idle" }, 5 * HOUR), false);
  assert.equal(isAsleep({ status: "idle", since: 0 }, undefined), false);
});

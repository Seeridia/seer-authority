import assert from "node:assert/strict";
import test from "node:test";
import { setupHistoryGuard } from "../src/components/console/use-setup-history";

test("cancel keeps the registration entry, and a later discard follows the original Back", () => {
  // The sidebar replaced step 3 with step 1, leaving step 2 one entry behind.
  const moves: number[] = [];
  const prompts: Array<() => void> = [];
  const guard = setupHistoryGuard(2, (delta) => moves.push(delta));
  const ask = (discard: () => void) => prompts.push(discard);

  assert.equal(guard(1, ask), true);
  assert.equal(guard(1, ask), true);
  assert.deepEqual(moves, [1]);
  assert.equal(prompts.length, 0);
  assert.equal(guard(2, ask), true);
  assert.equal(guard(2, ask), true);
  assert.equal(prompts.length, 1);
  prompts.pop(); // Continue editing without invoking the discard action.
  assert.deepEqual(moves, [1]);

  assert.equal(guard(1, ask), true);
  assert.equal(guard(2, ask), true);
  const discard = prompts.pop();
  assert.ok(discard);
  discard();
  discard();
  assert.deepEqual(moves, [1, 1, -1]);
  assert.equal(guard(1, ask), false);
  assert.equal(prompts.length, 0);
  assert.deepEqual(moves, [1, 1, -1]);
});

test("forward and multi-entry traversal replay only the confirmed destination", () => {
  const unexpected = () => assert.fail("unexpected discard prompt");
  const approve = (discard: () => void) => discard();
  for (const target of [0, 3, 5]) {
    const moves: number[] = [];
    const guard = setupHistoryGuard(2, (delta) => moves.push(delta));
    assert.equal(guard(target, unexpected), true);
    assert.equal(guard(2, approve), true);
    assert.deepEqual(moves, [2 - target, target - 2]);
    assert.equal(guard(target, unexpected), false);
  }
});

test("initializing twice, a clean editor and duplicate origin events do not move history", () => {
  const unexpected = () => assert.fail("unexpected history move or prompt");
  setupHistoryGuard(1, unexpected);
  const guard = setupHistoryGuard(1, unexpected);
  assert.equal(guard(1, unexpected), true);
  assert.equal(guard(0, null), false);
});

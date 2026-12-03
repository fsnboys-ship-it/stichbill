import assert from 'node:assert/strict';
import test from 'node:test';
import { applyStockCommand, MAX_STOCK_QUANTITY as max } from '../../packages/domain/dist/index.js';

const empty = Object.freeze({ quantity: 0, version: 0 });
const balance = (quantity, version) => Object.freeze({ quantity, version });
const opening = (quantity, expectedVersion = 0) => ({ kind: 'opening', quantity, expectedVersion, reason: ' Opening count ' });
const adjust = (delta, expectedVersion = 1) => ({ kind: 'adjustment', delta, expectedVersion, reason: 'Damaged item' });
const count = (countedQuantity, expectedVersion = 1) => ({ kind: 'count', countedQuantity, expectedVersion, reason: 'Physical count' });
const failure = (code) => ({ ok: false, code });

test('records opening stock once, without mutating the inputs', () => {
  const command = Object.freeze(opening(12));
  const result = applyStockCommand(empty, command);
  assert.deepEqual(result, {
    ok: true, balance: { quantity: 12, version: 1 },
    event: { kind: 'opening', reason: 'Opening count', beforeQuantity: 0, afterQuantity: 12, delta: 12, version: 1 },
    postsMovement: true,
  });
  assert.deepEqual(applyStockCommand(result.balance, opening(10, 1)), failure('opening_already_recorded'));
});

test('adjusts stock and refuses a deduction that would take it below zero', () => {
  const start = balance(5, 1);
  assert.deepEqual(applyStockCommand(start, adjust(-5)).balance, { quantity: 0, version: 2 });
  assert.deepEqual(applyStockCommand(start, adjust(1)).balance, { quantity: 6, version: 2 });
  assert.deepEqual(applyStockCommand(start, adjust(-6)), failure('insufficient_stock'));
});

test('rejects a stale count or adjustment instead of overwriting newer stock', () => {
  assert.deepEqual(applyStockCommand(balance(20, 3), count(18)), failure('stale_balance'));
  assert.deepEqual(applyStockCommand(balance(20, 3), adjust(-1)), failure('stale_balance'));
  assert.equal(applyStockCommand(balance(20, 3), count(18, 3)).event.delta, -2);
});

test('a matching physical count is audited without a movement', () => {
  const result = applyStockCommand(empty, count(-0, 0));
  assert.deepEqual(result.balance, { quantity: 0, version: 1 });
  assert.equal(result.event.delta, 0);
  assert.equal(result.postsMovement, false);
});

test('validates whole pieces, bounded reasons, nonzero adjustments and limits', () => {
  for (const qty of [-1, 0, 0.5, NaN, Infinity, max + 1]) {
    assert.deepEqual(applyStockCommand(empty, opening(qty)), failure('invalid_quantity'));
  }
  for (const delta of [0, -0.5, Infinity, -max - 1]) {
    assert.deepEqual(applyStockCommand(balance(4, 1), adjust(delta)), failure('invalid_quantity'));
  }
  assert.deepEqual(applyStockCommand(balance(4, 1), count(-1)), failure('invalid_quantity'));
  assert.deepEqual(applyStockCommand(balance(4, 1), { ...adjust(1), reason: '  ' }), failure('invalid_reason'));
  assert.deepEqual(applyStockCommand(balance(4, 1), { ...adjust(1), reason: 'x'.repeat(241) }), failure('invalid_reason'));
  assert.deepEqual(applyStockCommand(balance(max, 1), adjust(1)), failure('quantity_limit'));
  assert.deepEqual(applyStockCommand(balance(4, max), adjust(1, max)), failure('version_limit'));
  assert.deepEqual(applyStockCommand(balance(4, 0), opening(1)), failure('invalid_balance'));
  assert.deepEqual(applyStockCommand(empty, opening(1, 0.5)), failure('invalid_command'));
});

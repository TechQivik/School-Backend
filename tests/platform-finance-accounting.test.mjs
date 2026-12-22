import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceDueDate, journalLines } from '../src/controllers/platform-finance.controller.js';

const sum = (lines, key) => lines.reduce((total, line) => total + line[key], 0);

test('income journal balances and splits intra-state GST evenly', () => {
  const lines = journalLines({
    type: 'INCOME', amount: 118, taxAmount: 18, taxType: 'CGST_SGST', settlementAccount: 'BANK',
  });
  assert.equal(sum(lines, 'debit'), 118);
  assert.equal(sum(lines, 'credit'), 118);
  assert.deepEqual(lines.filter(line => line.accountCode.startsWith('22')).map(line => line.credit), [9, 9]);
});

test('expense journal balances input IGST against card payable', () => {
  const lines = journalLines({
    type: 'EXPENSE', amount: 118, taxAmount: 18, taxType: 'IGST', settlementAccount: 'CARD',
  });
  assert.equal(sum(lines, 'debit'), 118);
  assert.equal(sum(lines, 'credit'), 118);
  assert.equal(lines.find(line => line.accountCode === '2010').credit, 118);
  assert.equal(lines.find(line => line.accountCode === '1230').debit, 18);
});

test('monthly recurrence preserves the original day when a month is shorter', () => {
  const february = advanceDueDate(new Date('2026-01-31T00:00:00.000Z'), 'MONTHLY', 31);
  const march = advanceDueDate(february, 'MONTHLY', 31);
  assert.equal(february.toISOString().slice(0, 10), '2026-02-28');
  assert.equal(march.toISOString().slice(0, 10), '2026-03-31');
});

test('yearly recurrence clamps leap day without losing its anchor', () => {
  const next = advanceDueDate(new Date('2024-02-29T00:00:00.000Z'), 'YEARLY', 29);
  const following = advanceDueDate(next, 'YEARLY', 29);
  assert.equal(next.toISOString().slice(0, 10), '2025-02-28');
  assert.equal(following.toISOString().slice(0, 10), '2026-02-28');
});

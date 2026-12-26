import test from 'node:test';
import assert from 'node:assert/strict';
import { teacherActionsForModule } from '../src/utils/permissions.js';

test('teacher modules without a personal row inherit the saved Teacher role actions', () => {
  const personal = new Map([['STUDENTS', new Set()]]);
  assert.deepEqual(teacherActionsForModule('FEES', ['view', 'create'], personal), ['view', 'create']);
});

test('an explicit personal row still overrides the role for its module', () => {
  const personal = new Map([['STUDENTS', new Set()]]);
  assert.deepEqual(teacherActionsForModule('STUDENTS', ['view', 'edit'], personal), []);
});

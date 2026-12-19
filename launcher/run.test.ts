import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateBlocker } from './run.ts';

test('updateBlocker only allows a clean, pushed main', () => {
  assert.equal(updateBlocker({ branch: 'main', dirty: false, ahead: 0 }), null);
  assert.equal(updateBlocker({ branch: 'feature', dirty: false, ahead: 0 }), 'on branch feature');
  assert.equal(updateBlocker({ branch: '', dirty: false, ahead: 0 }), 'on branch (detached)');
  assert.equal(updateBlocker({ branch: 'main', dirty: true, ahead: 0 }), 'uncommitted changes');
  assert.equal(updateBlocker({ branch: 'main', dirty: false, ahead: 2 }), '2 unpushed commits');
});

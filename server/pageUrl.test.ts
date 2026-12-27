import assert from 'node:assert/strict';
import test from 'node:test';
import { pageFromHash, pageToHash } from '../src/utils/pageUrl.js';
import { appPages } from '../src/utils/navigationState.js';

test('every page name survives the trip through the address', () => {
  for (const page of appPages) assert.equal(pageFromHash(pageToHash(page)), page);
});

test('an address that is not exactly a page name is ignored', () => {
  for (const hash of ['', '#', '#/', '#/unknown', '#/staff/123456', '#/staff?vn=123456', '#/__proto__', '#/constructor']) {
    assert.equal(pageFromHash(hash), null, hash);
  }
});

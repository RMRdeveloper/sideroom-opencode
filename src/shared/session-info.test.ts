import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sessionParentID } from './session-info.ts';
import { createFakeOpenCodeHost } from './test-harness.ts';

describe('session info helper', () => {
  it('reads an existing parent id and returns undefined for root or empty ids', async () => {
    const host = createFakeOpenCodeHost('/tmp/project');
    host.setSessionParent('ses_child', 'ses_parent');
    assert.equal(await sessionParentID(host.ctx, 'ses_child'), 'ses_parent');
    assert.equal(await sessionParentID(host.ctx, 'ses_root'), undefined);
    host.setSessionParent('ses_empty', '');
    assert.equal(await sessionParentID(host.ctx, 'ses_empty'), undefined);
  });
});

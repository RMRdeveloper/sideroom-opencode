import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  PACKAGED_SKILLS_DIR,
  PACKAGE_ROOT,
  resolveSideroomConfigDir,
} from './paths.ts';

describe('package and config paths', () => {
  it('derives package roots and skill directories', () => {
    assert.equal(PACKAGE_ROOT, resolve(PACKAGE_ROOT));
    assert.equal(PACKAGED_SKILLS_DIR, join(PACKAGE_ROOT, 'skills'));
  });

  it('resolves config overrides in priority order', () => {
    assert.equal(
      resolveSideroomConfigDir({
        SIDEROOM_CONFIG_DIR: '  /tmp/sideroom-override  ',
        OPENCODE_CONFIG_DIR: '/tmp/opencode',
        XDG_CONFIG_HOME: '/tmp/xdg',
      }),
      resolve('/tmp/sideroom-override'),
    );
    assert.equal(
      resolveSideroomConfigDir({
        SIDEROOM_CONFIG_DIR: '   ',
        OPENCODE_CONFIG_DIR: '  /tmp/opencode  ',
        XDG_CONFIG_HOME: '/tmp/xdg',
      }),
      join(resolve('/tmp/opencode'), 'sideroom'),
    );
    assert.equal(
      resolveSideroomConfigDir({
        SIDEROOM_CONFIG_DIR: '',
        OPENCODE_CONFIG_DIR: '   ',
        XDG_CONFIG_HOME: '  /tmp/xdg  ',
      }),
      join(resolve('/tmp/xdg'), 'opencode', 'sideroom'),
    );
    assert.equal(
      resolveSideroomConfigDir({
        XDG_CONFIG_HOME: '  ',
      }),
      join(homedir(), '.config', 'opencode', 'sideroom'),
    );
    assert.equal(
      resolveSideroomConfigDir({}),
      join(homedir(), '.config', 'opencode', 'sideroom'),
    );
    assert.equal(
      resolveSideroomConfigDir({
        SIDEROOM_CONFIG_DIR: 'relative/config',
      }),
      resolve('relative/config'),
    );
  });
});

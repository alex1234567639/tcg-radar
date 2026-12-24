import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConfigError, loadConfig } from '../src/config.ts';

const base = { DATASET: 'demo', DATABASE_URL: 'postgres://localhost/x' };
const auth = { GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', ADMIN_GITHUB_ID: '123' };

describe('configuration', () => {
  it('refuses to start without a dataset or database', () => {
    for (const env of [{}, { ...base, DATASET: '' }, { ...base, DATASET: 'both' }, { DATASET: 'demo' }]) {
      assert.throws(() => loadConfig(env), ConfigError);
    }
  });

  it('has local defaults and no admin', () => {
    const config = loadConfig(base);
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 3001);
    assert.equal(config.publicOrigin, 'http://localhost:3000');
    assert.equal(config.adminDatabaseUrl, base.DATABASE_URL);
    assert.equal(config.adminAuth, null);
  });

  it('enables admin only with all three values, and a numeric id', () => {
    assert.equal(loadConfig({ ...base, ...auth }).adminAuth?.allowedGithubId, '123');
    for (const name of Object.keys(auth)) assert.equal(loadConfig({ ...base, ...auth, [name]: '' }).adminAuth, null);
    assert.throws(() => loadConfig({ ...base, ...auth, ADMIN_GITHUB_ID: 'octocat' }), ConfigError);
  });

  it('trusts only loopback proxies unless told otherwise, and never everyone', () => {
    assert.deepEqual(loadConfig(base).trustProxy, ['loopback']);
    assert.deepEqual(loadConfig({ ...base, TRUST_PROXY: ' ' }).trustProxy, ['loopback']);
    const list = 'loopback, 10.0.0.5,192.168.0.0/16,fd00::/8,uniquelocal';
    assert.deepEqual(loadConfig({ ...base, TRUST_PROXY: list }).trustProxy,
      ['loopback', '10.0.0.5', '192.168.0.0/16', 'fd00::/8', 'uniquelocal']);
    for (const bad of ['true', '*', '1', 'all', '0.0.0.0/0', '::/0', '10.0.0.0/33', '10.0.0.1,', 'proxy.local']) {
      assert.throws(() => loadConfig({ ...base, TRUST_PROXY: bad }), ConfigError, bad);
    }
  });

  it('refuses unusable ports and origins', () => {
    for (const extra of [{ PORT: 'x' }, { PORT: '70000' }, { PUBLIC_ORIGIN: 'ftp://x' }, { PUBLIC_ORIGIN: 'nonsense' }]) {
      assert.throws(() => loadConfig({ ...base, ...extra }), ConfigError);
    }
  });
});

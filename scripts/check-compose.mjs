import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), 'hostid-compose-'));
const emptyEnv = path.join(dir, 'empty.env');
const files = [];
const directories = [];
const env = { ...process.env };
for (const key of ['PORT', 'FRONTEND_PORT', 'SMTP_PORT', 'IMAGE_TAG']) {
  delete env[key];
}

try {
  // Compose v2 still validates env_file paths with --no-env-resolution.
  // Use an isolated copy with test-only env files, never deployment settings.
  for (const name of ['backend', 'docs']) {
    const directory = path.join(dir, name);
    mkdirSync(directory);
    directories.push(directory);
  }
  for (const [name, contents] of Object.entries({
    'empty.env': '',
    // Conflicting values verify the internal ports, database, and web root stay fixed.
    'docs/hostid.env': 'PORT=4567\nSMTP_PORT=4568\nDATABASE_URL=file:/fixture.db\nNODE_ENV=development\nHOSTID_WEB_ROOT=/fixture\nCF_TURNSTILE_SITE_KEY=compose-check\n',
    'backend/.env': 'PORT=4567\nSMTP_PORT=4568\nDATABASE_URL=file:/fixture.db\nNODE_ENV=development\nHOSTID_WEB_ROOT=/fixture\n',
  })) {
    const target = path.join(dir, name);
    writeFileSync(target, contents);
    files.push(target);
  }
  for (const file of ['docker-compose.yaml', 'docs/docker-compose.yaml']) {
    const fixture = path.join(dir, file);
    copyFileSync(path.join(root, file), fixture);
    files.push(fixture);
    const load = (overrides = {}) => JSON.parse(execFileSync('docker', [
      'compose', '--env-file', emptyEnv, '-f', fixture, 'config', '--format', 'json',
    ], { env: { ...env, ...overrides }, encoding: 'utf8' }));
    const check = (config, httpPort, smtpPort) => {
      assert.deepEqual(Object.keys(config.services), ['hostid']);
      const service = config.services.hostid;
      assert.equal(service.ports[0].published, httpPort);
      assert.equal(service.ports[0].target, 3000);
      assert.equal(service.ports[1].published, smtpPort);
      assert.equal(service.ports[1].target, 2525);
      assert.equal(service.environment.PORT, '3000');
      assert.equal(service.environment.SMTP_PORT, '2525');
      assert.equal(service.environment.NODE_ENV, 'production');
      assert.equal(service.environment.DATABASE_URL, 'file:/app/data/prod.db');
      assert.equal(service.environment.HOSTID_WEB_ROOT, '/app/public');
      assert.equal(service.init, true);
      assert.deepEqual(service.cap_drop, ['ALL']);
      assert.equal(service.volumes.length, 4);
      for (const [volume, target] of Object.entries({
        backend_data: '/app/data', backend_uploads: '/app/uploads',
        backend_logs: '/app/logs', backend_avatars: '/app/avatars',
      })) {
        assert.equal(service.volumes.find(v => v.target === target).source, volume);
        assert.equal(config.volumes[volume].name, `${config.name}_${volume}`);
      }
    };
    check(load(), '3000', '25');
    const configured = load({ PORT: '8080', FRONTEND_PORT: '8081', SMTP_PORT: '2526', IMAGE_TAG: 'sha-smoke' });
    check(configured, '8081', '2526');
    if (file.startsWith('docs/')) {
      assert.equal(configured.services.hostid.image, 'ghcr.io/ginpika/hostid:sha-smoke');
    } else {
      assert.equal(configured.services.hostid.image, 'hostid:local');
    }
    console.log(`Compose checks passed: ${file}`);
  }
} finally {
  for (const file of files.reverse()) unlinkSync(file);
  for (const directory of directories.reverse()) rmdirSync(directory);
  rmdirSync(dir);
}

import { expect } from 'chai';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Runs in its own process with its own config folder, because the store location is read at load time.
function inFreshProcess(script: string): any {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csdx-config-'));
  const root = process.cwd(); // mocha runs from the package folder
  try {
    const source = `
      const crypto = require('crypto'); const original = crypto.pbkdf2Sync; let derivations = 0;
      crypto.pbkdf2Sync = (...args) => { derivations++; return original(...args); };
      const config = require('./src').configHandler;
      const result = (() => { ${script} })();
      process.stdout.write('RESULT' + JSON.stringify(result));`;
    const out = execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', source], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, CS_CLI_CONFIG_PATH: dir, HOME: dir, XDG_CONFIG_HOME: dir, NODE_ENV: 'test' },
    });
    return JSON.parse(out.split('RESULT')[1]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('config store cache', function () {
  this.timeout(30000);

  it('derives the key once for repeated reads of an unchanged file', () => {
    const result = inFreshProcess(`
      config.set('region', { name: 'AWS-NA' }); config.get('region');
      const before = derivations; for (let i = 0; i < 50; i++) config.get('region');
      return derivations - before;`);
    expect(result).to.equal(0);
  });

  it('returns written values and keeps callers from changing the stored copy', () => {
    const result = inFreshProcess(`
      config.set('a.b', { c: 1 }); config.get('a.b').c = 2; const first = config.get('a.b').c;
      config.set('a.b', { c: 3 }); const second = config.get('a.b').c;
      config.delete('a.b'); return [first, second, config.get('a.b') === undefined];`);
    expect(result).to.deep.equal([1, 3, true]);
  });

  it('sees changes that another process writes', () => {
    const result = inFreshProcess(`
      config.set('x', 'old'); config.get('x');
      require('child_process').execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e',
        "require('./src').configHandler.set('x', 'new')"], { env: process.env });
      return config.get('x');`);
    expect(result).to.equal('new');
  });

  it('keeps every setting when several processes write at once', () => {
    const result = inFreshProcess(`
      require('child_process').execSync([1, 2, 3, 4, 5, 6].map((i) =>
        '"' + process.execPath + '" -r ts-node/register/transpile-only -e "require(\\'./src\\').configHandler.set(\\'p.k' + i + '\\', 1)" &'
      ).join(' ') + ' wait', { env: process.env, shell: '/bin/sh' });
      return Object.keys(config.get('p')).length;`);
    expect(result).to.equal(6);
  });

  it('does not let other users change the config files, including ones from earlier versions', function () {
    if (process.platform === 'win32') this.skip();
    const result = inFreshProcess(`
      const fs = require('fs'), path = require('path');
      config.set('a', 1);
      const dir = process.env.CS_CLI_CONFIG_PATH;
      const files = () => fs.readdirSync(dir).filter((f) => f.startsWith('contentstack_cli'));
      const modes = () => files().map((f) => fs.statSync(path.join(dir, f)).mode & 0o022);
      const first = modes();
      files().forEach((f) => fs.chmodSync(path.join(dir, f), 0o666));
      require('child_process').execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e',
        "require('./src').configHandler.get('a')"], { env: process.env });
      return [...first, ...modes()];`);
    expect(result).to.deep.equal([0, 0, 0, 0]);
  });
});

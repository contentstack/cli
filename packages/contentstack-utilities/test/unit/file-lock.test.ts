import { expect } from 'chai';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { withFileLock } from '../../src/file-lock';

describe('withFileLock', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'csdx-lock-'));
    file = join(dir, 'config.json');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('holds the lock while the action runs and releases it after', () => {
    const result = withFileLock(file, () => {
      expect(existsSync(`${file}.lock`)).to.equal(true);
      return 'done';
    });
    expect(result).to.equal('done');
    expect(existsSync(`${file}.lock`)).to.equal(false);
  });

  it('releases the lock when the action throws', () => {
    expect(() =>
      withFileLock(file, () => {
        throw new Error('boom');
      }),
    ).to.throw('boom');
    expect(existsSync(`${file}.lock`)).to.equal(false);
  });

  it('allows nested use on the same file', () => {
    expect(withFileLock(file, () => withFileLock(file, () => 1))).to.equal(1);
    expect(existsSync(`${file}.lock`)).to.equal(false);
  });

  it('replaces a lock left behind by a process that died', () => {
    writeFileSync(`${file}.lock`, '');
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${file}.lock`, old, old);
    const start = Date.now();
    expect(withFileLock(file, () => 'ran')).to.equal('ran');
    expect(Date.now() - start).to.be.lessThan(1000);
    expect(existsSync(`${file}.lock`)).to.equal(false);
  });

  it('still runs the action when the lock cannot be created', () => {
    expect(withFileLock(join(dir, 'missing', 'config.json'), () => 'ran')).to.equal('ran');
  });

  it('still runs the action when another process never lets go, and leaves its lock alone', function () {
    this.timeout(10_000);
    const future = new Date(Date.now() + 60_000);
    writeFileSync(`${file}.lock`, '');
    utimesSync(`${file}.lock`, future, future);
    expect(withFileLock(file, () => 'ran')).to.equal('ran');
    expect(existsSync(`${file}.lock`)).to.equal(true);
  });
});

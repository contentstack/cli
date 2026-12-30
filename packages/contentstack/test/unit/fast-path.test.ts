import { Config } from '@oclif/core';
import { expect } from 'chai';
import * as path from 'path';
import { restore, stub } from 'sinon';
import { runFastPath } from '../../src/fast-path';

const root = path.resolve(__dirname, '../..');

describe('fast path', () => {
  let output = '';

  async function run(argv: string[]): Promise<boolean> {
    output = '';
    const write = stub(process.stdout, 'write').callsFake((chunk: any) => {
      output += chunk;
      return true;
    });
    try {
      return await runFastPath(argv, root);
    } finally {
      write.restore();
    }
  }

  afterEach(() => restore());

  for (const flag of ['--version', '-v']) {
    it(`answers ${flag} with the oclif user agent`, async () => {
      expect(await run([flag])).to.equal(true);
      expect(output).to.match(/^@contentstack\/cli\/\d+\.\d+\.\d+\S* \S+ node-v\d+\S*\n$/);
    });
  }

  it('prints the same version text as oclif', async () => {
    const config = await Config.load(root);
    await run(['--version']);
    expect(output).to.equal(`${config.userAgent}\n`);
  });

  it('leaves ordinary commands to the normal route', async () => {
    expect(await run(['config:get:region'])).to.equal(false);
    expect(output).to.equal('');
  });

  it('leaves unknown and opt-in commands to the normal route, so their hooks can answer', async () => {
    expect(await run(['launch', '--help'])).to.equal(false);
    expect(output).to.equal('');
  });

  it('ignores help flags after --', async () => {
    expect(await run(['config:get:region', '--', '--help'])).to.equal(false);
  });
});

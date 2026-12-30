import { expect } from 'chai';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FsUtility } from '../../src/fs-utility';

describe('FsUtility chunk files', () => {
  let basePath: string;
  const read = (file: string) => JSON.parse(readFileSync(join(basePath, file), 'utf8'));

  beforeEach(() => {
    basePath = mkdtempSync(join(tmpdir(), 'fs-utility-'));
  });
  afterEach(() => rmSync(basePath, { recursive: true, force: true }));

  it('has a complete file on disk as soon as the file is completed', () => {
    const fs = new FsUtility({ basePath, indexFileName: 'index.json', chunkFileSize: 1, moduleName: 'entries' });
    fs.writeIntoFile([{ uid: 'a' }, { uid: 'b' }] as any, { mapKeyVal: true });
    fs.writeIntoFile([{ uid: 'c' }] as any, { mapKeyVal: true });
    fs.completeFile(true);

    const index = read('index.json');
    expect(Object.keys(index)).to.eql(['1']);
    expect(Object.keys(read(index['1']))).to.eql(['a', 'b', 'c']);
  });

  it('starts a new file once a file passes the size limit', () => {
    const fs = new FsUtility({ basePath, indexFileName: 'index.json', chunkFileSize: 0.01, moduleName: 'entries' });
    for (let i = 0; i < 10; i++) {
      fs.writeIntoFile([{ uid: `e${i}`, text: 'x'.repeat(6000) }] as any, { mapKeyVal: true });
    }
    fs.completeFile(true);

    const files = Object.values(read('index.json')) as string[];
    expect(files.length).to.be.greaterThan(1);
    expect(files.flatMap((file) => Object.keys(read(file)))).to.have.length(10);
    expect(readdirSync(basePath)).to.have.members([...files, 'index.json', 'metadata.json']);
  });
});

import { expect } from 'chai';
import { redactKeys, redactText } from '../../src/redact';

const isSensitive = (key: string) => /token/i.test(key);

describe('redactKeys', () => {
  it('redacts matching keys at any depth, including inside arrays', () => {
    const value = { token: 'a', keep: 1, list: [{ authToken: { nested: 'b' } }] };
    redactKeys(value, isSensitive);
    expect(value).to.deep.equal({ token: '[REDACTED]', keep: 1, list: [{ authToken: '[REDACTED]' }] });
  });

  it('handles circular references', () => {
    const value: any = { token: 'a', child: {} };
    value.child.parent = value;
    redactKeys(value, isSensitive);
    expect(value.token).to.equal('[REDACTED]');
    expect(value.child.parent).to.equal(value);
  });

  it('accepts values that are not objects', () => {
    for (const value of [undefined, null, 'token', 1]) expect(() => redactKeys(value, isSensitive)).to.not.throw();
  });
});

describe('redactText', () => {
  it('hides secrets in a request body, also when the text was escaped again', () => {
    const body = JSON.stringify({ user: { email: 'a@b.c', password: 'p"w\\d', tfa_token: '123' } });
    for (const text of [body, JSON.stringify({ data: body }), JSON.stringify(JSON.stringify({ data: body }))]) {
      const result = redactText(text);
      expect(result).to.not.contain('123').and.not.match(/p\\*"w/);
      expect(result).to.contain('a@b.c');
    }
    expect(JSON.parse(redactText(body))).to.deep.equal({
      user: { email: 'a@b.c', password: '[REDACTED]', tfa_token: '[REDACTED]' },
    });
  });

  it('hides secrets in addresses', () => {
    expect(redactText('GET https://x.io/a.png?authtoken=abc123&v=2 failed')).to.equal(
      'GET https://x.io/a.png?authtoken=[REDACTED]&v=2 failed',
    );
  });

  it('leaves other text alone', () => {
    const text = 'Management token alias "main" was not found. {"title":"token"}';
    expect(redactText(text)).to.equal(text);
  });

  it('is applied to text inside logged objects, including read-only properties', () => {
    const value: any = { request: { data: '{"password":"abc"}' } };
    Object.defineProperty(value, 'url', {
      value: '/a?token=abc', enumerable: true, writable: false, configurable: true,
    });
    redactKeys(value, isSensitive);
    expect(JSON.stringify(value)).to.not.contain('abc');
  });
});

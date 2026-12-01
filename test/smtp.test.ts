import { test } from 'node:test';
import assert from 'node:assert/strict';
import { smtpMail } from '../src/smtp/index.ts';

test('smtpMail: nothing to send with when there is no SMTP server', () => {
  const saved = process.env.SMTP_URL;
  delete process.env.SMTP_URL;
  try {
    assert.equal(smtpMail(), undefined);
    assert.equal(typeof smtpMail({ url: 'smtp://127.0.0.1:1' }), 'function');
  } finally {
    if (saved !== undefined) process.env.SMTP_URL = saved;
  }
});

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { findLiteralSecrets, locateConfigDir, SECRET_PATHS } from '../src/platform/config/index.js';

describe('committed-secret guard (Review Focus 5)', () => {
  const dir = locateConfigDir({});
  const files = readdirSync(dir).filter((f) => /^application.*\.yaml$/.test(f) && f !== 'application-local.yaml');

  it('sees the committed files', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'application.yaml',
        'application-development.yaml',
        'application-test.yaml',
        'application-production.yaml',
        'application-local.example.yaml',
      ]),
    );
  });

  for (const file of files) {
    it(`${file} holds secrets only as placeholders`, () => {
      const tree = (parse(readFileSync(join(dir, file), 'utf8')) ?? {}) as unknown;
      expect(findLiteralSecrets(file, tree)).toEqual([]);
    });
  }

  it('lists the documented secret keys', () => {
    for (const p of [
      'auth.jwtSecret', 'admin.password', 'gemini.apiKey', 'whatsapp.accessToken', 'whatsapp.appSecret',
      'whatsapp.verifyToken', 'blobStore.s3.accessKeyId', 'blobStore.s3.secretAccessKey', 'sentry.dsn', 'database.url',
    ]) {
      expect(SECRET_PATHS.has(p)).toBe(true);
    }
  });

  it('a literal secret fails with the file and key named', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'kiran-guard-'));
    mkdirSync(tmp, { recursive: true });
    writeFileSync(join(tmp, 'application-bad.yaml'), 'auth:\n  jwtSecret: abc123\n');
    const tree = parse(readFileSync(join(tmp, 'application-bad.yaml'), 'utf8')) as unknown;
    const found = findLiteralSecrets('application-bad.yaml', tree);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/application-bad\.yaml.*auth\.jwtSecret/);
  });

  it('a default after the colon is allowed only in the development and test files', () => {
    const tree = { auth: { jwtSecret: '${JWT_SECRET:dev-secret}' } };
    expect(findLiteralSecrets('application-development.yaml', tree)).toEqual([]);
    expect(findLiteralSecrets('application-test.yaml', tree)).toEqual([]);
    expect(findLiteralSecrets('application.yaml', tree)).toHaveLength(1);
    expect(findLiteralSecrets('application-production.yaml', tree)).toHaveLength(1);
    expect(findLiteralSecrets('application.yaml', { auth: { jwtSecret: '${JWT_SECRET}' } })).toEqual([]);
  });
});

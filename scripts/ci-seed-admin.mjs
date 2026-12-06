#!/usr/bin/env node
/**
 * One-click deploy: close the first-run window. Until an admin password exists,
 * /admin/setup is open to whoever reaches it first (src/middleware.ts, bootstrap).
 * An unattended deploy would leave that window open on a public URL, so when the
 * QIWU_ADMIN_PASSWORD secret is provided we seed its hash before the store is
 * ever reachable with an empty password.
 *
 * Uses the app's own hashPassword() (PBKDF2, features/auth/password.ts) so the
 * login code verifies it unchanged. Writes SQL to the path given as argv[2];
 * `ON CONFLICT DO NOTHING` means a password the owner later changes in the admin
 * is never overwritten by a redeploy.
 *
 * The plaintext is read from the environment, never printed, never written.
 */
import { writeFileSync } from 'node:fs';
import { hashPassword } from '../src/features/auth/password.ts';

const out = process.argv[2];
if (!out) {
  console.error('usage: ci-seed-admin.mjs <out.sql>');
  process.exit(2);
}
const password = process.env.QIWU_ADMIN_PASSWORD ?? '';
if (password.length < 12) {
  console.error('QIWU_ADMIN_PASSWORD must be at least 12 characters.');
  process.exit(1);
}

const hash = await hashPassword(password);
// pbkdf2$<n>$<base64>$<base64>: no quotes possible, but refuse anything else.
if (!/^pbkdf2\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/.test(hash)) {
  console.error('Unexpected hash format; refusing to write SQL.');
  process.exit(1);
}
writeFileSync(
  out,
  `INSERT INTO settings (key, value) VALUES ('admin_password_hash', '${hash}') ON CONFLICT(key) DO NOTHING;\n`,
  { mode: 0o600 },
);
console.log('✓ Admin password hash prepared (existing passwords are kept).');

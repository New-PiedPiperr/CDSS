/**
 * Regression tests for the audit security/authz/export work ported onto
 * current main (2026-12-25 reconciliation).
 *
 * The original audit-branch version of this file asserted pre-merge
 * clinical question IDs (e.g. hip_hiposthipoa_q1). Main's newer clinical
 * branching/rules supersede those, and are covered by the
 * test_20261222 and test_20261223 suites. This file therefore covers only
 * the selectively ported non-clinical work, plus rule-file integrity
 * (duplicate IDs / mojibake) which remains valid on main.
 * Clinician sign-off remains provisional; nothing here asserts it.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('=== TEST SUITE: AUDIT SECURITY REGRESSIONS ===\n');

// 1. Role routing helper is edge-safe and strict.
{
  const src = read('src/lib/role-routes.js');
  assert.ok(src.includes("ADMIN: '/admin/dashboard'"));
  assert.ok(src.includes("CLINICIAN: '/clinician/dashboard'"));
  assert.ok(src.includes("PATIENT: '/patient/dashboard'"));
  const proxy = read('src/proxy.js');
  assert.ok(proxy.includes('getDashboardPathForRole'), 'proxy uses role-routes');
  assert.ok(
    !/startsWith\('\/clinician'\) &&\s*role !== 'CLINICIAN' &&/.test(proxy),
    'proxy must not let ADMIN into clinician portal'
  );
  assert.ok(
    !/startsWith\('\/patient'\) &&\s*role !== 'PATIENT' &&/.test(proxy),
    'proxy must not let ADMIN into patient portal'
  );
  console.log('  PASS [1]: strict role isolation in proxy');
}

// 2. Authz helpers exist with ownership/assignment checks.
{
  const src = read('src/lib/authz.js');
  for (const name of [
    'isValidObjectId',
    'isAllowedFileUrl',
    'isClinicianAssignedToPatient',
    'authorizeSessionAccess',
    'canUsersInteract',
  ]) {
    assert.ok(src.includes(name), `authz defines ${name}`);
  }
  assert.ok(src.includes("parsed.protocol === 'https:'"), 'file URLs must be https');
  console.log('  PASS [2]: authz helpers present');
}

// 3. Patient export is patient-only, own-records only, no-store.
{
  const src = read('src/app/api/patient/export/route.js');
  assert.ok(src.includes('ROLES.PATIENT'), 'export restricted to patients');
  assert.ok(src.includes('session.user.id'), 'export scoped to session user');
  assert.ok(src.includes("select('-password"), 'export excludes password');
  assert.ok(src.includes("'Cache-Control': 'no-store'"), 'export is no-store');
  assert.ok(src.includes('internal:'), 'export excludes internal case files');
  console.log('  PASS [3]: patient export scoping');
}

// 4. Rate limiting is durable (Mongo TTL), used by OTP/forgot-password.
{
  const model = read('src/models/RateLimit.js');
  assert.ok(model.includes('expireAfterSeconds: 0'), 'RateLimit has TTL index');
  assert.ok(model.includes('consumeRateLimit'));
  for (const rel of [
    'src/app/api/otp/send/route.js',
    'src/app/api/auth/forgot-password/route.js',
  ]) {
    assert.ok(read(rel).includes('consumeRateLimit'), `${rel} rate limited`);
  }
  console.log('  PASS [4]: durable rate limiting wired');
}

// 5. Assessment submit keeps main clinical path plus audit guards.
{
  const src = read('src/app/api/assessment/submit/route.js');
  assert.ok(src.includes('ALLOWED_REGIONS'), 'region allowlist present');
  assert.ok(src.includes("replace(/_region$/, '')"), 'region ids normalised');
  assert.ok(src.includes('skippedMandatory'), 'skipped mandatory rejected');
  assert.ok(src.includes('isAllowedFileUrl'), 'media URLs filtered');
  assert.ok(src.includes('mediaUrls: sanitizedMediaUrls'));
  assert.ok(src.includes('buildDeterministicAnalysis'), 'main deterministic diagnosis kept');
  assert.ok(src.includes('biodataValid'), 'main biodata validation kept');
  console.log('  PASS [5]: submit guards + main clinical path');
}

// 6. Rule-file integrity on current main.
{
  const rulesDir = path.join(root, 'public', 'rules');
  for (const file of fs.readdirSync(rulesDir).filter((f) => f.endsWith(' Region.json'))) {
    const raw = fs.readFileSync(path.join(rulesDir, file), 'utf8');
    assert.ok(!raw.includes('â†’'), `${file} must not contain mojibake arrows`);
    const data = JSON.parse(raw);
    const seen = new Set();
    for (const c of data.conditions || []) {
      for (const q of c.questions || []) {
        assert.ok(!seen.has(q.id), `Duplicate question ID ${q.id} in ${file}`);
        seen.add(q.id);
      }
    }
  }
  console.log('  PASS [6]: rule files have unique IDs, clean UTF-8');
}

console.log('\n=== ALL AUDIT SECURITY REGRESSION TESTS PASSED ===\n');

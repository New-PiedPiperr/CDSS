// Open Queue 404 + dashboard counts / patient list after claim.
const fs = require('fs');
const assert = require('assert');
const read = (p) => fs.readFileSync(p, 'utf8');

const hero = read('src/components/dashboard/clinician/ClinicianHero.js');
assert(!hero.includes('/clinician/dashboard/patients'), 'Open Queue must not link to nonexistent route');
assert(hero.includes("'/clinician/cases'"), 'Open Queue goes to Case View queue');

const dash = read('src/app/(dashboard)/(clinician)/clinician/dashboard/page.js');
assert(dash.includes("export const dynamic = 'force-dynamic'"), 'dashboard not cached');
assert(
  dash.includes("const OPEN_STATUSES = ['assigned', 'pending_review', 'submitted_to_therapist']"),
  'counts include every open claimed status'
);

for (const p of [
  'src/app/(dashboard)/(clinician)/clinician/patients/page.js',
  'src/app/(dashboard)/(clinician)/clinician/cases/page.js',
]) {
  assert(read(p).includes("export const dynamic = 'force-dynamic'"), `${p} not cached`);
}

const claim = read('src/app/api/diagnosis/[id]/route.js');
assert(claim.includes("!['completed', 'archived'].includes(session.status)"), 'claim assigns any open status');
assert(claim.includes("revalidatePath('/clinician/patients')"), 'claim revalidates patient list');
assert(claim.includes("revalidatePath('/clinician/dashboard')"), 'claim revalidates dashboard');

const guided = read('src/app/api/diagnosis/[id]/guided-test/route.js');
assert(guided.includes("!['completed', 'archived'].includes(ds.status)"), 'guided-test claim assigns any open status');

console.log('open queue / counts / patient list after claim: PASS');

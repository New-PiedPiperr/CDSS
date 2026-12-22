# CDSS client fix, 22 Dec 2026

Scope shipped: elbow pattern + branching engine + clinician bypass + red
overlay + wrist/hip wording (Dr Odetunde comments, Gemini meeting notes).
Reproduce data changes with `node scripts/apply-20261222-fixes.js`.
Verify with `node test/test_20261222_client_fixes.js`.

## What changed
- Elbow rebuilt from Elbow_Region.docx: Q1 part of elbow (front/back/outer/
  inner) branches conditions; Q5 split into 4 aggravator questions; Q6
  repetitive movement yes/no, level low/medium/high only if yes; no diagnosis
  names in options; swelling/pain at outer side layman wording; palpation,
  Maudsley, Cozen, Mill, valgus stress, hook test are clinician-only;
  X-ray/lab are recommended tests, never patient questions.
- Engine: `dependsOn` conditional children, `clinicianOnly` bypass for
  patients (recorded as skipped, confidence note on summary, never blocks),
  clinician role sees observation/provocative steps, any red-flag answer sets
  `pendingRedFlag` for the overlay and stays on record.
- UI: full red overlay on red-flag answers (continue anyway or finish and
  seek care), red/black option colouring removed so confirming answers are
  not leaked, layman help text under questions, summary lists skipped
  clinician tests with confidence note.
- Wrist: palm side / back of hand / thumb side / little-finger side labels,
  "How did your symptoms start?", pain-feel multiselect incl. dull pain and
  unable to pinpoint, rest vs night and forearm vs arm split, lump/swelling
  on your wrist, hospital-late wording, deformity vs unable-to-move split,
  hard/immobile vs rapidly growing split, both red-flagged.
- Hip: groin or front of hip, side of hip, front of hip with snapping,
  repetitive hip bending/straightening (running, dancing).
- All regions: junk options removed (headings and provocative-test
  instructions that leaked in as answers; test names preserved as clinician
  recommended_tests), examiner questions marked clinician-only, red-flag
  answers flagged (deformity, unable to move/bear weight, fever, weight
  loss, bowel/bladder/saddle, hot swollen joint, hard immobile or rapidly
  growing lump, night pain not relieved by rest, severe instability,
  progressive weakness).

## Region walk test (patient, first-option path, age 45)
Ankle 9 asked, Cervical 11, Elbow 21, Hip 77, Knee 199, Lumbar 18,
Shoulder 17, Wrist 62. All complete, no clinician-only question shown to
patient, no junk options. Elbow outer/inner branching, Q5/Q6, red trigger,
clinician visibility and wrist/hip wording asserted in
test/test_20261222_client_fixes.js.

## Gaps still open (next batch, needs clinical sign-off)
- Hip, wrist, knee are single "Initial Assessment" blocks: every condition
  script runs in sequence, so patient walks are 62-199 questions. They need
  the elbow treatment: split into named conditions with location/onset
  branching and rule-outs. Knee doc conditions include PFPS, meniscus,
  muscle strains, ligament sprains, patellar dislocation, ITBS, patellar
  tendinopathy, pes anserine bursitis, OCD, Baker's cyst, inflammatory/
  septic arthritis. Hip: OA, GTPS, FAI, labral tear, AVN, snapping hip.
  Wrist: CTS, De Quervain's, sprain, TFCC, ganglion, intersection,
  scaphoid, Kienbock's.
- Cervical JSON has only disc herniation + spondylosis; myelopathy/stenosis
  red paths and Spurling/distraction clinician tests from plan not present.
- Shoulder: clavicle fracture path and tingling-to-cervical branch not
  verified against doc.
- General Features (QVAS, muscle charting 0-5, ROM, myotome/dermatome) not
  built; clinician-optional vs required still undecided.
- Wrist pictorial labelled diagram not added; layman text labels + help
  text shipped instead. Needs clinician-approved image.
- Age bands: elbow/wrist condition ages kept as entry criteria; wrist Q1
  age range still not well defined per Dr Odetunde. Scoring weights and
  red-flag hard-stop vs warn-continue remain clinical decisions; shipped
  behaviour is warn with continue-anyway, flag retained.
- 4 pre-existing test failures on main (test_branching_q17,
  test_clinician_tests_integrity, test_color_skip_to_next_condition,
  test_question_options_integrity) fail identically before this change.

## Gap fixes (same day, after live full walks)
Reproduce with `node scripts/apply-20261222-gap-fixes.js`.
Verify with `node test/test_20261222_gap_fixes.js`.

- Hip/Knee/Wrist condition blocks gated by Q1 pain location via
  `dependsOn` (knee muscle/ligament/dislocation/fracture blocks on trauma
  Yes, septic block on fever/hot-knee Yes with red flag). Repeated
  in-block "Where is the pain located?" questions removed. Routing only,
  no scoring/likelihood changes.
- Patient location walks (No-where-available path): Hip groin 31, side
  20, buttock 34, snapping 9, deep groin 23 (was 77). Knee front 34,
  below kneecap 21, inner 34, outer 32, back 15, deep/all-over 32
  (was 199). Wrist palm 20, back 25, fingers 14, whole hand 26, thumb
  16, little-finger 13 (was 62). First-option walks: Hip 31, Knee 48
  (trauma+fever Yes path), Wrist 20.
- Knee examiner questions clinician-only: patellar alignment/tracking,
  patella alta, genu recurvatum, Q angle, hypermobility, effusion,
  atrophy, ligament stability, osteophytes, tenderness, pes anserinus,
  popliteal findings, passive ROM, apprehension, systemically ill, etc.
  Summary skipped-tests list now only includes gated blocks entered.
- Layman wording: Malleolus, Clavicular region, Anterior/Medial/Lateral,
  Gradual insidious, Crepitus, cervical Flexion/Extension, wrist "pan"
  typo; junk/duplicate options stripped.
- Cervical: trauma question added, stiffness/night-pain moved early,
  lower-back/buttock crossover removed. Shoulder: neck options removed,
  posture/palpation clinician-only. Elbow: outer-side RA/OA questions
  only for outer-part pain.
- Engine: dependsOn matching fixed for answer values containing commas.
- Tests: 13/17 pass; same 4 pre-existing failures as before this batch.

## Polish fixes (same day, after second live full walks)
Reproduce with `node scripts/apply-20261222-polish-fixes.js`.
Verify with `node test/test_20261222_polish_fixes.js`.

- Hip groin: FAI-block duplicates of onset/describe/aggravates/rest/
  clicking/stiffness/radiate/night-pain removed (aggravating options
  merged into the retained question); "Advanced OA" sleep note rewritten
  in plain language. Groin walk 31 -> 25.
- Knee: OA and trauma/fever questions already answered in the
  front-of-knee block suppressed for front pain only (engine dependsOn
  now supports rule arrays and exclude rules; parenthetical option
  values match their cleaned display form). Grammar fixed (Do your
  pain, Is chills), RTA/prosthesis/immunosuppression/malaise plain.
- Lumbar: paraesthesia and weakness duplicates removed; numbness,
  radiating-pain and eye-symptom follow-ups conditional on parent Yes.
- Shoulder: clavicle -> collarbone; repeated location, tingling,
  onset, pain-nature and night-pain duplicates removed.
- Wrist: lump follow-ups only after lump/swelling Yes; night-symptom
  and radiate duplicates removed; hard/fixed lump question made
  patient-visible (parentheses had hidden it).
- Ankle: lowercase "when?" -> "When is the stiffness worst?", only
  after stiffness Yes.
- First-option walks: Ankle 9, Cervical 13, Elbow 18, Hip 25, Knee 55
  (trauma+fever Yes; front block now reachable), Lumbar 16, Shoulder
  16, Wrist 20. No exact duplicate question text in any walk.
- Tests: 14/18 pass; same 4 pre-existing failures as before.

## Knee near-duplicate fixes (same day)
Reproduce with `node scripts/apply-20261222-knee-near-duplicates.js`.
Verify with `node test/test_20261222_knee_near_duplicates.js`.

- Front trauma+fever walk 55 -> 47: prolonged-bending (q15 retained),
  reduced-loading (q6), night pain (merged into q10), kneecap out
  (q21), instability/recurrence (q20/q12), locking after trauma (q19),
  snap/crack (merged into q47 pop), stops-walking when already unable
  to bear weight (q87) no longer re-asked.
- Other locations cut harder by suppressing later equivalents only
  where the earlier question was asked (exclude rules listing every
  earlier answer; engine exclude now passes when parent unasked, so
  paths that never saw the earlier question keep the later one):
  trauma+fever walks below 71 -> 54, inner 82 -> 58, outer 80 -> 58,
  back 63 -> 53, deep/all-over 80 -> 50. No-trauma/no-fever: front
  27 -> 24, below 23 -> 20, inner/outer 34 -> 27, deep 32 -> 20,
  back unchanged 15.
- Same-block exact repeats deleted: onset q46, swelling/bruising q51,
  snap/crack q94, fever history q209, joint-swelling history q210,
  squatting q132, deeper-squat q133. Below-kneecap grammar fixed.
- Caveat: location routing unchanged; suppressed questions keep their
  effects on paths where they are still asked, but a suppressed
  question no longer contributes its (mostly empty) effects on paths
  where the retained equivalent was asked. Clinical sign-off may want
  some discriminators back (e.g. night pain vs sleep, recurrence).
- Tests: 15/19 pass; same 4 pre-existing failures as before.

## Mild-overlap + clinician + general-features fixes (same day)
Reproduce with `node scripts/apply-20261222-mild-overlaps.js`.
Verify with `node test/test_20261222_mild_overlaps.js`.

- Hip: groin aggravates/rest repeats deleted (standing merged into
  aggravators), sleep-disturbed vs red-flag night pain clarified;
  side/buttock/deep block repeats suppressed where earlier asked.
  Walks: groin 25 -> 23, side 20 -> 14, buttock 36 -> 26,
  deep 23 -> 17, snapping 9.
- Knee: front 47 -> 45; history question injury-only (instability
  asked once), swelling timing clarified, warmth suppressed after
  hot-knee Yes (redness kept), bear-weight immediate vs now,
  bending restriction suppressed after straightening difficulty.
- Wrist: palm 20 -> 18; radiate forearm/arm and night/wake merged,
  lump aggravator lump-specific, later-block onset/trauma/swelling/
  aggravates suppressed. Back 26 -> 20, whole hand 25 -> 18,
  thumb side 16 -> 8, little-finger 13 -> 11.
- Cervical: patient 13 -> 12; numbness/tingling/reduced feeling
  merged, aggravate/relieve gained "Neither movement". Clinician-only
  Spurling, distraction, rotation <60 degrees, plus myelopathy
  rule-out prompt when cough/strain Yes and stenosis prompt when
  movement restricted Yes (existing doc effects, no new scoring).
- Shoulder: 16 -> 13, collarbone path 11 (impingement block gated
  out, deformity only collarbone), swelling vs bruising split,
  aggravators merged, tingling Yes routes to clinician Spurling
  (cervical radiculitis), collarbone clinician X-ray check.
- Ankle: 9 -> 8, pain+stiffness repeat deleted, plain history wording.
- General Features: data existed as raw text only. Per-region
  clinician-only general examination added as final condition behind
  a clinician gate (optional): Pain QVAS 0-10, muscle charting 0-5
  groups, ROM with normal ranges, myotome, dermatome, all from
  General_Features.docx, empty effects. Patients never see it and
  it is excluded from the patient skipped-tests list.
- Tests: 16/20 pass; same 4 pre-existing failures as before.
- Caveats: QVAS recorded 0-10 (doc names QVAS without a scale);
  muscle charting grouped, not per-muscle; hip/lumbar have no muscle
  charting in the doc, so only QVAS/myotome/dermatome (+ROM lumbar).
  Clinical sign-off still needed for routing and general-exam scope.

## Plain skipped-checks list (same day)
Verify with `node test/test_20261222_plain_skipped_list.js`.

- Patient summary no longer joins the raw clinician questions
  (clinical terms, named tests, truncated text). Each skipped
  hands-on check maps to a plain grouped label, for example
  "pressing gently to find sore spots", "checking how far it moves",
  "checking muscle strength", "checking for swelling or a lump".
- Heading is now "Checks still to be done in person" and the note
  reads "Some hands-on checks were not done, so this result is not
  final until a clinician examines you in person."
- Test walks every region as a patient and checks every
  clinician-only question maps to a label with no clinical terms;
  the visible list is deduplicated and at most 8 items.
- Tests: 16/20 pass; same 4 pre-existing failures as before.


## Clinician decisions (22 Dec evening)
Verify with `node test/test_20261222_clinician_decisions.js`.

- Location routing stays narrow; current age bands and current
  scoring effects unchanged.
- Red flags: no patient banner, warning, overlay, summary notice or
  submission notice at all. Flags are logged only in the clinician
  record/trace (`redFlags`) for clinician review.
- Red overlay styling on answer options removed from patient UI;
  `optionColor` remains an internal engine routing signal only and
  is never rendered.
- Existing wrist diagram (`public/images/wrist.png`) now shows on
  the wrist location question.
- General examination remains clinician-optional behind its gate.

## Back-prefill regression fix (22 Dec evening, after live test)
Verify with `node test/test_20261222_back_prefill.js`.

- Going Previous (or back from summary) now highlights the answer
  being returned to in neutral primary styling. Before, selectedAnswer
  reset to null/[] so the earlier choice looked identical to the rest.
- `getBackPrefill` in the engine: single-select returns the option
  value, multiselect returns the rawValue array filtered to current
  options, open-ended returns the typed text, Skipped prefills nothing.
- No red styling, no patient red-flag banner; red flags stay
  clinician-logged only. Routing/scoring/age bands untouched.
- Tests: 19/23 pass; same 4 pre-existing failures as before.

## Final audit fix (22 Dec 2026, evening)
- Hip (6), knee (13), wrist (8) rebuilt from flattened general blocks into named doc conditions with red branching; elbow defining questions now red, RA/OA location-scoped.
- Cervical Gradual super-override removed; ankle Sever's diagnosable, compartment syndrome separate, jumps removed; lumbar inverted rule-outs fixed; shoulder clavicle + missing doc conditions added, subacute expanded.
- Engine: skip neutral, parentheses no longer hide patient questions, super-override removed, age/sex criteria parsed (age soft signalling except approximate child band, to avoid age gaps), primary suspicion = confirmed diagnosis, AI payload includes temporaryDiagnosis + skipped clinician tests.
- Clinician: tests attach for hip/knee/wrist, Start Test always visible, guided-test validation/claim, skipped checks + red flags shown to clinician, unassigned cases listed/claimable, test steps capped/cleaned, condition-specific outcome.
- Red flags remain silent for patient, logged for clinician. Narrow location routing, current scoring effects kept.

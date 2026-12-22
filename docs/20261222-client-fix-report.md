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

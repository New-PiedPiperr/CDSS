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

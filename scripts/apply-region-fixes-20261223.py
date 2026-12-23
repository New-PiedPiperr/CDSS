#!/usr/bin/env python3
"""Apply 23 Dec 2026 CDSS region rule fixes (emergency first, document reds).

Idempotent transformations over public/rules/*.json. Each region function
encodes the audit/spec for that region; run after any rules re-ingest.
"""
import copy
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
RULES = ROOT / "public" / "rules"


def load(name):
    return json.loads((RULES / name).read_text())


def save(name, data):
    data["extracted_at"] = "2026-12-23T08:00:00.000Z"
    (RULES / name).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def cond(data, name):
    return next(c for c in data["conditions"] if c["name"] == name)


def qmap(condition):
    return {q["id"]: q for q in condition["questions"]}


def set_red(question, values):
    if isinstance(values, str):
        values = [values]
    for ans in question.get("answers", []):
        eff = ans.setdefault("effects", {})
        eff["optionColor"] = "red" if ans["value"] in values else None
        # Red mechanism replaces score-only likelihood nudges on the
        # defining question itself.
        if ans["value"] in values:
            eff["increase_likelihood"] = []


def clear_red(question):
    for ans in question.get("answers", []):
        ans.setdefault("effects", {})["optionColor"] = None


def yes_no(qid, text, red_value, category="general", **extra):
    q = {
        "id": qid,
        "question": text,
        "category": category,
        "answers": [
            {"value": v, "effects": {
                "rule_out": [], "increase_likelihood": [], "decrease_likelihood": [],
                "next_questions": [], "red_flag": False, "red_flag_text": None,
                "notes": None, "optionColor": "red" if v == red_value else None}}
            for v in ("Yes", "No")
        ],
        "inputType": "select", "patientVisible": True,
    }
    q.update(extra)
    return q


def reorder(condition, ids):
    by_id = qmap(condition)
    ordered = [by_id[i] for i in ids if i in by_id]
    rest = [q for q in condition["questions"] if q["id"] not in ids]
    condition["questions"] = ordered + rest


def cervical():
    data = load("Cervical Region.json")
    hern = cond(data, "Cervical Disc Herniation")
    spond = cond(data, "Cervical Spondylosis")
    h, s = qmap(hern), qmap(spond)

    # Missing document questions.
    if "cervical_q11" not in h:
        hern["questions"].append(yes_no(
            "cervical_q11",
            "Do you also have any pain around your lower back, buttocks, thigh or legs?",
            "No"))
    if "cervical_q14" not in h:
        hern["questions"].append(yes_no(
            "cervical_q14",
            "Do you experience impaired sensations in your arm and forearm?",
            "Yes", category="neurological"))
    if "cervical_q26" not in s:
        spond["questions"].append(yes_no(
            "cervical_q26",
            "Do you also have any pain around your lower back, buttocks, thigh, or legs?",
            "Yes",
            dependsOn={"questionId": "cervical_q11", "values": ["Yes", "No"], "exclude": True},
            duplicateOf="cervical_q11"))
    h, s = qmap(hern), qmap(spond)

    # Location options from document.
    for q in (h["cervical_q1"], s["cervical_q15"]):
        values = [a["value"] for a in q["answers"]]
        for extra in ("Back and buttocks", "Leg"):
            if extra not in values:
                q["answers"].append({"value": extra, "effects": {
                    "rule_out": [], "increase_likelihood": [], "decrease_likelihood": [],
                    "next_questions": [], "red_flag": False, "red_flag_text": None,
                    "notes": None, "optionColor": None}})

    # Split merged numbness/impaired sensation.
    h["cervical_q4"]["question"] = "Do you feel numbness in any form?"
    s["cervical_q18"]["question"] = "Do you feel numbness in any form?"

    # Document reds, herniation (q10/q12 flipped).
    for qid, val in [
        ("cervical_q1", "Neck"), ("cervical_q2", "Sudden"),
        ("cervical_q4", "Yes"), ("cervical_q5", "Bending your neck forward"),
        ("cervical_q6", "Tilting your head back"), ("cervical_q7", "Yes"),
        ("cervical_q8", "Yes"), ("cervical_q9", "Yes"),
        ("cervical_q10", "No"), ("cervical_q11", "No"),
        ("cervical_q12", "No"), ("cervical_q13", "Yes"),
        ("cervical_q14", "Yes"),
    ]:
        set_red(h[qid], val)
    # Neck-and-arm must not boost herniation.
    for ans in h["cervical_q1"]["answers"]:
        ans["effects"]["increase_likelihood"] = []
    for ans in h["cervical_q2"]["answers"]:
        ans["effects"]["increase_likelihood"] = []

    # Document reds, spondylosis full defining set.
    for qid, val in [
        ("cervical_q15", ["Neck", "Neck and arm"]),
        ("cervical_q16", "Gradual"), ("cervical_q18", "Yes"),
        ("cervical_q19", "Tilting your head back"),
        ("cervical_q20", "Bending your neck forward"),
        ("cervical_q21", "No"), ("cervical_q22", "Yes"),
        ("cervical_q23", "No"), ("cervical_q24", "Yes"),
        ("cervical_q25", "No"), ("cervical_q26", "Yes"),
        ("cervical_q27", "Yes"), ("cervical_q28", "Yes"),
        ("cervical_q29", "Yes"),
    ]:
        set_red(s[qid], val)
    for ans in s["cervical_q16"]["answers"]:
        ans["effects"]["increase_likelihood"] = []

    # Stiffness is not a spondylosis document item.
    spond["questions"] = [q for q in spond["questions"]
                          if q["id"] != "cervical_stiffness_q"]
    s = qmap(spond)

    # Duplicate carry-over map + suppression values.
    dup = {
        "cervical_q15": "cervical_q1", "cervical_q16": "cervical_q2",
        "cervical_q18": "cervical_q4", "cervical_q19": "cervical_q5",
        "cervical_q20": "cervical_q6", "cervical_q21": "cervical_q7",
        "cervical_q23": "cervical_q9", "cervical_q25": "cervical_q10",
        "cervical_q26": "cervical_q11", "cervical_q27": "cervical_q12",
        "cervical_q28": "cervical_q13",
    }
    for qid, twin in dup.items():
        s[qid]["duplicateOf"] = twin
    s["cervical_q15"]["dependsOn"] = {
        "questionId": "cervical_q1",
        "values": ["Neck", "Neck and arm", "Back and buttocks", "Leg"],
        "exclude": True,
    }

    # Clinician rule-out probes reachable, exempt from ruled-out filter.
    for qid in ("cervical_clin_myelopathy", "cervical_clin_stenosis"):
        h[qid]["ruleOutProbe"] = True
        h[qid]["clinicianOnly"] = True
        h[qid]["patientVisible"] = False
    s["cervical_clin_myelopathy_spond"].update({
        "ruleOutProbe": True, "clinicianOnly": True, "patientVisible": False,
        "dependsOn": [
            {"anyOf": [
                {"questionId": "cervical_q9", "values": ["Yes"]},
                {"questionId": "cervical_q23", "values": ["Yes"]}]},
            {"questionId": "cervical_clin_myelopathy",
             "values": ["Myelopathy suspected, refer", "Myelopathy not suspected", "Not done"],
             "exclude": True},
        ],
    })
    s["cervical_clin_stenosis_spond"].update({
        "ruleOutProbe": True, "clinicianOnly": True, "patientVisible": False,
        "dependsOn": [
            {"anyOf": [
                {"questionId": "cervical_q10", "values": ["Yes"]},
                {"questionId": "cervical_q25", "values": ["Yes"]}]},
            {"questionId": "cervical_clin_stenosis",
             "values": ["Stenosis suspected, refer", "Stenosis not suspected", "Not done"],
             "exclude": True},
        ],
    })
    # Spondylosis Spurling blue test.
    if "cervical_clin_spurling_spond" not in s:
        sp = copy.deepcopy(h["cervical_clin_spurling"])
        sp["id"] = "cervical_clin_spurling_spond"
        sp["dependsOn"] = {
            "questionId": "cervical_clin_spurling",
            "values": ["Positive", "Negative", "Not done"], "exclude": True}
        spond["questions"].append(sp)

    hern["confirm_after_questions"] = ["cervical_clin_myelopathy"]
    for crit in spond.get("entry_criteria", []):
        if "above 39" in crit.get("description", ""):
            crit["description"] = crit["description"].replace("above 39", "above 40")

    reorder(hern, [
        "cervical_trauma_q", "cervical_q1", "cervical_q2", "cervical_q4",
        "cervical_q5", "cervical_q6", "cervical_q7", "cervical_q8",
        "cervical_q9", "cervical_clin_myelopathy", "cervical_q10",
        "cervical_clin_stenosis", "cervical_q11", "cervical_q12",
        "cervical_q13", "cervical_clin_spurling", "cervical_clin_distraction",
        "cervical_clin_rotation", "cervical_q14",
    ])
    reorder(spond, [
        "cervical_q15", "cervical_q16", "cervical_q18", "cervical_q19",
        "cervical_q20", "cervical_q21", "cervical_q22", "cervical_q23",
        "cervical_clin_myelopathy_spond", "cervical_q24", "cervical_q25",
        "cervical_clin_stenosis_spond", "cervical_q26", "cervical_q27",
        "cervical_q28", "cervical_clin_spurling_spond", "cervical_q29",
    ])
    save("Cervical Region.json", data)


# ---------------------------------------------------------------------------
# Shared helpers for the remaining regions. All transformations are
# idempotent: re-running after a rules re-ingest or on already-fixed JSON
# must not duplicate questions, answers, or dependsOn rules.
# ---------------------------------------------------------------------------

def find_q(data, qid):
    for c in data["conditions"]:
        for q in c["questions"]:
            if q["id"] == qid:
                return c, q
    return None, None


def get_q(data, qid):
    _, q = find_q(data, qid)
    if q is None:
        raise KeyError(qid)
    return q


def blank_effects():
    return {
        "rule_out": [], "increase_likelihood": [], "decrease_likelihood": [],
        "next_questions": [], "red_flag": False, "red_flag_text": None,
        "notes": None, "optionColor": None,
    }


def ans(question, value):
    for a in question.get("answers", []):
        if a["value"] == value:
            a.setdefault("effects", blank_effects())
            return a
    a = {"value": value, "effects": blank_effects()}
    question.setdefault("answers", []).append(a)
    return a


def set_eff(question, value, **kw):
    eff = ans(question, value).setdefault("effects", blank_effects())
    for k, v in kw.items():
        eff[k] = copy.deepcopy(v)
    return eff


def add_increase(question, value, names):
    eff = ans(question, value).setdefault("effects", blank_effects())
    cur = eff.get("increase_likelihood") or []
    for n in names:
        if n not in cur:
            cur.append(n)
    eff["increase_likelihood"] = cur


def remove_increase(question, value, names=None):
    eff = ans(question, value).setdefault("effects", blank_effects())
    if names is None:
        eff["increase_likelihood"] = []
    else:
        eff["increase_likelihood"] = [
            n for n in (eff.get("increase_likelihood") or []) if n not in names]


def set_flag(question, value, text=None):
    eff = ans(question, value).setdefault("effects", blank_effects())
    eff["red_flag"] = True
    if text:
        eff["red_flag_text"] = text
    elif not eff.get("red_flag_text"):
        eff["red_flag_text"] = "Clinical concern detected"


def clear_flag(question, value):
    eff = ans(question, value).setdefault("effects", blank_effects())
    eff["red_flag"] = False
    eff["red_flag_text"] = None


def make_q(qid, text, options, category="general", **extra):
    """options: list of (value, red_bool) or plain values."""
    answers = []
    for opt in options:
        if isinstance(opt, tuple):
            value, red = opt
        else:
            value, red = opt, False
        eff = blank_effects()
        eff["optionColor"] = "red" if red else None
        answers.append({"value": value, "effects": eff})
    q = {"id": qid, "question": text, "category": category,
         "answers": answers, "inputType": "select", "patientVisible": True}
    q.update(extra)
    return q


def clinician_q(qid, text, host, category="observation"):
    q = make_q(qid, text, ["Yes", "No"], category=category,
               clinicianOnly=True, patientVisible=False)
    add_increase(q, "Yes", [host])
    return q


def add_question(condition, question, after=None, before=None):
    existing = qmap(condition).get(question["id"])
    if existing is not None:
        return existing
    if after:
        idx = [q["id"] for q in condition["questions"]].index(after)
        condition["questions"].insert(idx + 1, question)
    elif before:
        idx = [q["id"] for q in condition["questions"]].index(before)
        condition["questions"].insert(idx, question)
    else:
        condition["questions"].append(question)
    return question


def delete_question(data, qid):
    for c in data["conditions"]:
        c["questions"] = [q for q in c["questions"] if q["id"] != qid]


def move_question(data, qid, target_name, after=None, before=None):
    src, q = find_q(data, qid)
    if q is None:
        raise KeyError(qid)
    target = cond(data, target_name)
    if src is target:
        return q
    src["questions"] = [x for x in src["questions"] if x["id"] != qid]
    return add_question(target, q, after=after, before=before)


def ensure_condition(data, name, tests=None, entry=None, **fields):
    for c in data["conditions"]:
        if c["name"] == name:
            break
    else:
        c = {"name": name, "entry_criteria": [], "recommended_tests": [],
             "confirmation_methods": [], "observations": [], "questions": []}
        data["conditions"].append(c)
    if tests is not None:
        c["recommended_tests"] = list(tests)
        if "tests" in c or data.get("region") == "wrist":
            c["tests"] = list(tests)
    if entry is not None:
        c["entry_criteria"] = copy.deepcopy(entry)
    for k, v in fields.items():
        c[k] = copy.deepcopy(v)
    return c


def reorder_conditions(data, names):
    by_name = {c["name"]: c for c in data["conditions"]}
    ordered = [by_name[n] for n in names if n in by_name]
    rest = [c for c in data["conditions"] if c["name"] not in names]
    data["conditions"] = ordered + rest


def rule_parents(rule):
    if isinstance(rule, dict) and "anyOf" in rule:
        out = set()
        for sub in rule["anyOf"]:
            out |= rule_parents(sub)
        return out
    if isinstance(rule, dict) and rule.get("questionId"):
        return {rule["questionId"]}
    return set()


def gate_condition(condition, gate, preserve_parents=()):
    """Set the routing gate on every question, preserving named
    intra-condition dependsOn rules (child questions, suppressions)."""
    gate_rules = []
    if gate:
        gate_rules = copy.deepcopy(gate if isinstance(gate, list) else [gate])
    for q in condition["questions"]:
        existing = q.get("dependsOn")
        existing_rules = []
        if existing:
            existing_rules = existing if isinstance(existing, list) else [existing]
        preserved = [r for r in existing_rules
                     if rule_parents(r) & set(preserve_parents)]
        rules = []
        for r in gate_rules + preserved:
            if r not in rules:
                rules.append(copy.deepcopy(r))
        if not rules:
            q.pop("dependsOn", None)
        elif len(rules) == 1:
            q["dependsOn"] = rules[0]
        else:
            q["dependsOn"] = rules


def add_depends(question, rule):
    existing = question.get("dependsOn")
    rules = []
    if existing:
        rules = existing if isinstance(existing, list) else [existing]
    if rule not in rules:
        rules.append(copy.deepcopy(rule))
    question["dependsOn"] = rules[0] if len(rules) == 1 else rules


def age_entry(*descriptions):
    return [{"type": "age", "description": d} for d in descriptions]


def normalize_clinician_questions(data):
    """Blue/objective items: clinician-only, plain (never defining), and a
    positive finding scores toward the host instead of ruling it out."""
    for c in data["conditions"]:
        for q in c["questions"]:
            if not (q.get("clinicianOnly") or q.get("patientVisible") is False):
                q["patientVisible"] = True
                continue
            if c.get("is_general"):
                continue
            q["clinicianOnly"] = True
            q["patientVisible"] = False
            red_values = [a["value"] for a in q.get("answers", [])
                          if a.get("effects", {}).get("optionColor") == "red"]
            for a in q.get("answers", []):
                a.setdefault("effects", blank_effects())["optionColor"] = None
            positives = red_values or [
                v for v in ("Yes", "Positive", "Fracture suspected, refer for X-ray",
                            "Weak or deformed")
                if any(a["value"] == v for a in q.get("answers", []))]
            for v in positives:
                # A clinician finding that rules another condition out
                # must not also score toward the host (super-override).
                if ans(q, v).get("effects", {}).get("rule_out"):
                    remove_increase(q, v, [c["name"]])
                else:
                    add_increase(q, v, [c["name"]])


def finalize_condition_order(data):
    """Plain context and clinician checks before the final defining red,
    so diagnosis never fires before they are asked. Any-red screens,
    confirm-after blocks, and general blocks keep their own order."""
    for c in data["conditions"]:
        if c.get("is_general") or c.get("diagnosis_mode") == "any_red":
            continue
        if c.get("confirm_after_questions"):
            continue
        patient_reds = [
            q for q in c["questions"]
            if not q.get("clinicianOnly") and q.get("patientVisible") is not False
            and any(a.get("effects", {}).get("optionColor") == "red"
                    for a in q.get("answers", []))]
        if not patient_reds:
            continue
        final = patient_reds[-1]
        clinician = [q for q in c["questions"]
                     if q is not final and (q.get("clinicianOnly")
                                            or q.get("patientVisible") is False)]
        rest = [q for q in c["questions"] if q is not final and q not in clinician]
        c["questions"] = rest + clinician + [final]


def lumbar():
    data = load("Lumbar Region.json")
    nslbp = cond(data, "Non-specific low-back pain")
    ces = cond(data, "Cauda Equina Syndrome")
    sciatica = cond(data, "Sciatica")
    stenosis = cond(data, "Lumbar spinal stenosis")
    disc = cond(data, "Lumbar Disc Herniation")
    axial = cond(data, "Axial spondyloarthropathy")
    screen = ensure_condition(
        data, "Spinal infection / tumour (screen)",
        tests=["Blood tests for infection and inflammation",
               "MRI of the lumbar spine"],
        entry=[], diagnosis_mode="any_red")
    ces["diagnosis_mode"] = "any_red"

    # General screen is q1-q9 only; fever/weight loss move to the
    # infection/tumour screen, merged bladder/bowel q10 is deleted
    # (split q36/q37 in CES immediately follow).
    delete_question(data, "lumbar_q10")
    delete_question(data, "lumbar_q31")  # duplicate of q1 both-legs
    move_question(data, "lumbar_q11", screen["name"])
    move_question(data, "lumbar_q12", screen["name"])
    move_question(data, "lumbar_q32", screen["name"])
    g = qmap(nslbp)
    for qid in ("lumbar_q1", "lumbar_q2", "lumbar_q4", "lumbar_q5",
                "lumbar_q6", "lumbar_q7", "lumbar_q8"):
        g[qid]["mandatory"] = True
    add_increase(g["lumbar_q4"], "Standing", ["Lumbar spinal stenosis"])
    add_increase(g["lumbar_q4"], "Walking", ["Lumbar spinal stenosis"])
    add_increase(g["lumbar_q7"], "Yes", ["Sciatica"])
    set_flag(g["lumbar_q8"], "Yes",
             "Recent trauma to the lower back needs assessment to rule out fracture.")
    nslbp["recommended_tests"] = []
    nslbp["fallback_diagnosis"] = {
        "requires": {
            "lumbar_q1": ["Lower back only"],
            "lumbar_q6": ["No"], "lumbar_q7": ["No"], "lumbar_q8": ["No"],
            "lumbar_q36": ["No"], "lumbar_q37": ["No"], "lumbar_q38": ["No"],
            "lumbar_q11": ["No"], "lumbar_q12": ["No"],
        },
        "requires_no_red_flags": True,
    }
    reorder(nslbp, [f"lumbar_q{i}" for i in range(1, 10)])

    # CES any-red screen, ungated, nothing discarded by a first No.
    c = qmap(ces)
    for qid in ("lumbar_q33", "lumbar_q34", "lumbar_q36", "lumbar_q37"):
        set_red(c[qid], "Yes")
        c[qid].pop("dependsOn", None)
    c["lumbar_q33"]["category"] = "neurological"
    c["lumbar_q34"]["category"] = "neurological"
    clear_red(c["lumbar_q38"])
    add_increase(c["lumbar_q38"], "Yes", ["Cauda Equina Syndrome"])
    add_question(ces, clinician_q(
        "lumbar_ces_obs1",
        "Clinician: Check Babinski sign and clonus for upper motor neuron involvement.",
        "Cauda Equina Syndrome"))
    reorder(ces, ["lumbar_q35", "lumbar_q33", "lumbar_q34", "lumbar_q36",
                  "lumbar_q37", "lumbar_q38", "lumbar_ces_obs1"])

    # Infection/tumour screen from existing questions only.
    s = qmap(screen)
    s["lumbar_q32"]["question"] = "Have you ever had a tumour or cancer?"
    clear_red(s["lumbar_q32"])
    remove_increase(s["lumbar_q32"], "Yes", ["Cauda Equina Syndrome"])
    add_increase(s["lumbar_q32"], "Yes", [screen["name"]])
    for qid in ("lumbar_q11", "lumbar_q12"):
        set_red(s[qid], "Yes")
        s[qid].pop("dependsOn", None)
    add_increase(s["lumbar_q11"], "Yes", ["Axial spondyloarthropathy"])
    reorder(screen, ["lumbar_q11", "lumbar_q12", "lumbar_q32"])

    # Sciatica: restored paraesthesia red, location gate, clinician tests.
    add_question(sciatica, yes_no(
        "lumbar_q13",
        "Do you have tingling, numbness, or pins and needles in the affected leg?",
        "Yes", category="neurological"))
    for qid, text in [
        ("lumbar_sci_obs1", "Clinician: Is the knee jerk reflex reduced or absent?"),
        ("lumbar_sci_obs2", "Clinician: Is the ankle jerk reflex reduced or absent?"),
        ("lumbar_sci_test1", "Clinician: Straight-leg raise (Lasegue) test positive?"),
        ("lumbar_sci_test2", "Clinician: Bragard test positive?"),
        ("lumbar_sci_test3", "Clinician: Bowstring test positive?"),
    ]:
        add_question(sciatica, clinician_q(qid, text, "Sciatica"))
    gate_condition(sciatica, {"anyOf": [
        {"questionId": "lumbar_q1",
         "values": ["Radiates down one leg", "Radiates down both legs"]}]})
    add_depends(get_q(data, "lumbar_q18"),
                {"questionId": "lumbar_q35", "values": ["Yes"], "exclude": True})
    sciatica["recommended_tests"] = [
        t for t in sciatica.get("recommended_tests", [])
        if not any(k in t for k in ("Femoral", "Kernig", "Milgram", "MRI",
                                    "Radiographic"))]
    reorder(sciatica, ["lumbar_q14", "lumbar_q13", "lumbar_q15", "lumbar_q16",
                       "lumbar_q18", "lumbar_sci_obs1", "lumbar_sci_obs2",
                       "lumbar_sci_test1", "lumbar_sci_test2",
                       "lumbar_sci_test3", "lumbar_q17"])

    # Stenosis: whole-leg numbness red restored, erectile plain with N/A,
    # tenderness clinician plain, clinician tests before final red.
    st = qmap(stenosis)
    set_red(st["lumbar_q21"], "Yes")
    clear_red(st["lumbar_q24"])
    ans(st["lumbar_q24"], "Not applicable")
    st["lumbar_q25"]["clinicianOnly"] = True
    st["lumbar_q25"]["patientVisible"] = False
    st["lumbar_q25"]["category"] = "observation"
    clear_red(st["lumbar_q25"])
    for qid, text in [
        ("lumbar_sten_obs1", "Clinician: Is a wide-based gait present?"),
        ("lumbar_sten_obs2", "Clinician: Is Trendelenburg sign present?"),
        ("lumbar_sten_obs3", "Clinician: Is Romberg test positive?"),
        ("lumbar_sten_obs4", "Clinician: Is the Achilles tendon reflex diminished?"),
        ("lumbar_sten_test1", "Clinician: Bicycle stress test suggests stenosis?"),
        ("lumbar_sten_test2", "Clinician: Two-stage treadmill test suggests stenosis?"),
        ("lumbar_sten_test3", "Clinician: Lumbar extension-loading test positive?"),
    ]:
        add_question(stenosis, clinician_q(qid, text, "Lumbar spinal stenosis"))
    gate_condition(stenosis, {"anyOf": [
        {"questionId": "lumbar_q1",
         "values": ["Radiates down one leg", "Radiates down both legs"]},
        {"questionId": "lumbar_q4", "values": ["Walking", "Standing"]}]})
    reorder(stenosis, ["lumbar_q19", "lumbar_q20", "lumbar_q21", "lumbar_q22",
                       "lumbar_q24", "lumbar_q25", "lumbar_sten_obs1",
                       "lumbar_sten_obs2", "lumbar_sten_obs3",
                       "lumbar_sten_obs4", "lumbar_sten_test1",
                       "lumbar_sten_test2", "lumbar_sten_test3", "lumbar_q23"])

    # Disc: leg-radiation or sudden-onset gate, clinician tests.
    for qid, text in [
        ("lumbar_disc_obs1", "Clinician: Is there tenderness in the paraspinal muscles?"),
        ("lumbar_disc_obs2", "Clinician: Is there paraspinal muscle spasm?"),
        ("lumbar_disc_obs3", "Clinician: Are patellar or ankle reflexes reduced?"),
        ("lumbar_disc_obs4", "Clinician: Is Trendelenburg sign present?"),
        ("lumbar_disc_test1", "Clinician: Straight-leg raise (Lasegue) test positive?"),
        ("lumbar_disc_test2", "Clinician: Bragard test positive?"),
        ("lumbar_disc_test3", "Clinician: Bowstring test positive?"),
        ("lumbar_disc_test4", "Clinician: Femoral nerve stretch test positive?"),
        ("lumbar_disc_test5", "Clinician: Kernig test positive?"),
        ("lumbar_disc_test6", "Clinician: Milgram test positive?"),
    ]:
        add_question(disc, clinician_q(qid, text, "Lumbar Disc Herniation"))
    gate_condition(disc, {"anyOf": [
        {"questionId": "lumbar_q1",
         "values": ["Radiates down one leg", "Radiates down both legs"]},
        {"questionId": "lumbar_q2", "values": ["Sudden"]}]},
        preserve_parents=("lumbar_q29",))
    disc["recommended_tests"] = [
        t for t in disc.get("recommended_tests", [])
        if t not in ("Radiographic confirmation:",)]
    reorder(disc, ["lumbar_q26", "lumbar_q27", "lumbar_q28", "lumbar_q29",
                   "lumbar_disc_obs1", "lumbar_disc_obs2", "lumbar_disc_obs3",
                   "lumbar_disc_obs4", "lumbar_disc_test1", "lumbar_disc_test2",
                   "lumbar_disc_test3", "lumbar_disc_test4", "lumbar_disc_test5",
                   "lumbar_disc_test6", "lumbar_q30"])

    # Axial: core reds only; risk/context items demoted to score-only so
    # one absent feature (e.g. psoriasis) cannot discard the condition.
    ax = qmap(axial)
    for qid in ("lumbar_q39", "lumbar_q43", "lumbar_q44", "lumbar_q45",
                "lumbar_q46", "lumbar_q47", "lumbar_q48", "lumbar_q49"):
        clear_red(ax[qid])
        add_increase(ax[qid], "Yes", ["Axial spondyloarthropathy"])
    for qid in ("lumbar_q40", "lumbar_q41", "lumbar_q42"):
        set_red(ax[qid], "Yes")
    for qid, text in [
        ("lumbar_ax_test1", "Clinician: Is lateral lumbar flexion reduced?"),
        ("lumbar_ax_test2", "Clinician: Modified Schober test reduced?"),
        ("lumbar_ax_test3", "Clinician: Is chest expansion reduced?"),
        ("lumbar_ax_test4", "Clinician: Is occiput-to-wall distance increased?"),
        ("lumbar_ax_test5", "Clinician: Is tragus-to-wall distance increased?"),
        ("lumbar_ax_test6", "Clinician: Is intermalleolar distance reduced?"),
    ]:
        add_question(axial, clinician_q(qid, text, "Axial spondyloarthropathy"))
    axial["entry_criteria"] = [
        {"type": "age", "description": "Age (teens and early adults)"},
        {"type": "sex", "description": "Sex (Male)"}]
    gate_condition(axial, {"anyOf": [
        {"questionId": "lumbar_q1", "values": ["Lower back only"]},
        {"questionId": "lumbar_q5", "values": ["Exercise"]}]})
    reorder(axial, ["lumbar_q39", "lumbar_q40", "lumbar_q41", "lumbar_q43",
                    "lumbar_q44", "lumbar_q45", "lumbar_q46", "lumbar_q47",
                    "lumbar_q48", "lumbar_q49", "lumbar_ax_test1",
                    "lumbar_ax_test2", "lumbar_ax_test3", "lumbar_ax_test4",
                    "lumbar_ax_test5", "lumbar_ax_test6", "lumbar_q42"])

    reorder_conditions(data, [
        "Non-specific low-back pain", "Cauda Equina Syndrome",
        "Spinal infection / tumour (screen)", "Sciatica",
        "Lumbar spinal stenosis", "Lumbar Disc Herniation",
        "Axial spondyloarthropathy", "General Examination (clinician)"])
    normalize_clinician_questions(data)
    finalize_condition_order(data)
    save("Lumbar Region.json", data)


def knee():
    data = load("Knee Region.json")
    FRONT = "Front of the knee (around the kneecap)"
    BELOW = "Below the kneecap"
    INNER = "Inner side of the knee"
    OUTER = "Outer side of the knee"
    BACK = "Back of the knee"
    DEEP = "Deep inside the knee or all over"
    initial = cond(data, "Initial Assessment")
    septic = cond(data, "Inflammatory / Septic Arthritis")
    fracture = cond(data, "Knee Fractures")
    dislocation = cond(data, "Patellar Dislocation / Subluxation")
    pfps = cond(data, "Patellofemoral Pain Syndrome")
    meniscus = cond(data, "Meniscus Tears")
    ligament = cond(data, "Ligament Sprains")
    muscle = cond(data, "Muscle Strains")
    oa = cond(data, "Knee Osteoarthritis")
    itbs = cond(data, "Iliotibial Band Syndrome")
    tend = cond(data, "Patellar / Quadriceps Tendinopathy")
    pes = cond(data, "Pes Anserine Bursitis")
    ocd = cond(data, "Osteochondritis Dissecans")
    baker = cond(data, "Baker’s Cyst")
    dvt = ensure_condition(
        data, "Deep Vein Thrombosis",
        tests=["Doppler ultrasound", "D-dimer",
               "CT pulmonary angiography if chest symptoms"],
        entry=[], confirm_after_questions=["knee_dvt_q2", "knee_dvt_q3"])

    iq = qmap(initial)
    iq["knee_region_q2"]["category"] = "history"
    iq["knee_region_q2"]["mandatory"] = True
    iq["knee_general_fever"]["mandatory"] = True

    # Septic first, ungated by fever; core presentation flagged for the
    # clinician even if a later risk-factor red exits the block.
    gate_condition(septic, None)
    sq = qmap(septic)
    for qid, value in [
        ("knee_region_q206", "Severe, constant pain"),
        ("knee_region_q206_rest", "Yes"),
        ("knee_region_q207", "Unable to bear weight"),
        ("knee_region_q215", "Yes"), ("knee_region_q217", "Yes"),
        ("knee_region_q218", "Yes"), ("knee_region_q219", "Yes"),
    ]:
        set_flag(sq[qid], value,
                 "Possible septic arthritis: hot, swollen, severely painful knee needs urgent clinician assessment.")

    # DVT safety screen (new): one merged red trigger, then plain
    # follow-ups collected before the diagnosis completes.
    if "knee_dvt_q1" not in qmap(dvt):
        q1 = make_q(
            "knee_dvt_q1",
            "Do you have any of these: swelling of one calf or leg, calf pain without an injury, chest pain, or breathlessness?",
            [("Calf or leg swelling", True),
             ("Calf pain without injury", True),
             ("Chest pain", True), ("Breathlessness", True),
             "None of these"])
        for v in ("Calf or leg swelling", "Calf pain without injury",
                  "Chest pain", "Breathlessness"):
            set_flag(q1, v,
                     "Possible deep vein thrombosis or pulmonary embolism needs urgent clinician assessment.")
        dvt["questions"].append(q1)
        q2 = yes_no("knee_dvt_q2",
                    "Is one calf or leg bigger, redder or warmer than the other?",
                    None)
        set_flag(q2, "Yes",
                 "One calf or leg bigger, redder or warmer than the other: possible deep vein thrombosis.")
        add_increase(q2, "Yes", ["Deep Vein Thrombosis"])
        dvt["questions"].append(q2)
        q3 = yes_no(
            "knee_dvt_q3",
            "Have you recently had a long journey, been immobile, had surgery, been pregnant, or had a blood clot before?",
            None)
        set_flag(q3, "Yes", "Recent clot risk factor reported.")
        add_increase(q3, "Yes", ["Deep Vein Thrombosis"])
        dvt["questions"].append(q3)
    reorder(dvt, ["knee_dvt_q1", "knee_dvt_q2", "knee_dvt_q3"])

    # Fracture mechanism OR-merges: one question, either mechanism red.
    fq = qmap(fracture)
    if "knee_region_q86" in fq:
        q85 = fq["knee_region_q85"]
        q85["question"] = "How did the injury happen?"
        q85["answers"] = []
        for v in ("High-impact injury, such as a fall from height or road traffic accident",
                  "Direct blow to the front of the knee"):
            a = ans(q85, v)
            a["effects"]["optionColor"] = "red"
            set_flag(q85, v, "High-energy or direct-blow knee injury: rule out fracture.")
        ans(q85, "Neither of these")
        delete_question(data, "knee_region_q86")
    fq = qmap(fracture)
    if "knee_region_q92" in fq:
        q87 = fq["knee_region_q87"]
        q87["question"] = "Were you immediately unable to put weight on the leg, or does the pain stop you from walking?"
        delete_question(data, "knee_region_q92")
    if "knee_region_q91" in fq:
        q90 = fq["knee_region_q90"]
        q90["question"] = "Do you have difficulty straightening the knee, or are you unable to lift the leg while keeping it straight?"
        delete_question(data, "knee_region_q91")
    fq = qmap(fracture)
    set_flag(fq["knee_region_q88"], "Yes",
             "Severe swelling straight after knee injury: rule out fracture or major internal injury.")
    gate_condition(fracture, {"questionId": "knee_region_q2", "values": ["Yes"]})

    # Dislocation reachable for recurrent front-knee episodes too.
    dq = qmap(dislocation)
    set_flag(dq["knee_region_q69"], "Yes",
             "Kneecap moved out of place: assess for dislocation and associated injury.")
    set_flag(dq["knee_region_q70"], "No",
             "Kneecap did not go back into place on its own: urgent clinician assessment.")
    set_flag(dq["knee_region_q77"], "Yes",
             "Visible lateral displacement of the kneecap.")
    gate_condition(dislocation, {"anyOf": [
        {"questionId": "knee_region_q2", "values": ["Yes"]},
        {"questionId": "knee_region_q1", "values": [FRONT]}]})

    # PFPS: no-trauma gate, inverted reds flipped, hip-pain rule-out live,
    # tendinopathy sites exit PFPS.
    pq = qmap(pfps)
    set_red(pq["knee_region_q7"], "No")
    set_red(pq["knee_region_q12"], "No")
    set_red(pq["knee_region_q23"], "No")
    set_flag(pq["knee_region_q23"], "Yes",
             "Hip pain with knee pain: consider referred hip pathology.")
    q22 = pq["knee_region_q22"]
    q22["question"] = "Where exactly is the pain around the kneecap?"
    q22["answers"] = []
    ans(q22, "Bottom tip of the kneecap")
    ans(q22, "Top of the kneecap")
    a = ans(q22, "Neither")
    a["effects"]["optionColor"] = "red"
    add_increase(q22, "Bottom tip of the kneecap",
                 ["Patellar / Quadriceps Tendinopathy"])
    add_increase(q22, "Top of the kneecap",
                 ["Patellar / Quadriceps Tendinopathy"])
    gate_condition(pfps, [
        {"questionId": "knee_region_q1", "values": [FRONT]},
        {"questionId": "knee_region_q2", "values": ["No"]}])

    # Meniscus: front locking probe lands here; twisting demoted so the
    # gradual/degenerative presentation is not discarded at question 1.
    mq = qmap(meniscus)
    clear_red(mq["knee_region_q29"])
    add_increase(mq["knee_region_q29"], "Yes", ["Meniscus Tears"])
    gate_condition(meniscus, {"anyOf": [
        {"questionId": "knee_region_q1", "values": [INNER, OUTER, DEEP]},
        {"questionId": "knee_region_q19", "values": ["Yes"]}]})

    # Ligament: direct blow is a valid mechanism (LCL/MCL), subtype plain,
    # palpation tenderness clinician-only.
    lq = qmap(ligament)
    q45 = lq["knee_region_q45"]
    for v in ("Non-contact: cutting, pivoting, decelerating",
              "Direct blow / contact",
              "Hyperextension or rotational stress"):
        ans(q45, v)["effects"]["optionColor"] = "red"
    ans(q45, "No injury, it came on gradually")
    add_question(ligament, make_q(
        "knee_region_q48", "Where is the pain worst?",
        ["Inner side of the knee", "Outer side of the knee",
         "Front or deep inside the knee"]), after="knee_region_q45")
    for v in ("Inner side of the knee", "Outer side of the knee",
              "Front or deep inside the knee"):
        add_increase(get_q(data, "knee_region_q48"), v, ["Ligament Sprains"])
    tend_q = lq["knee_region_q51_tenderness"]
    tend_q["clinicianOnly"] = True
    tend_q["patientVisible"] = False
    tend_q["category"] = "observation"
    gate_condition(ligament, {"anyOf": [
        {"questionId": "knee_region_q2", "values": ["Yes"]},
        {"questionId": "knee_region_q20", "values": ["Yes"]}]})

    gate_condition(muscle, {"questionId": "knee_region_q2", "values": ["Yes"]})

    # OA inverted reds flipped; spurious rule-outs deleted.
    oq = qmap(oa)
    set_red(oq["knee_region_q56"], "No")
    set_eff(oq["knee_region_q56"], "No", rule_out=[])
    set_flag(oq["knee_region_q56"], "Yes",
             "Night pain in the knee: consider inflammatory or septic cause.")
    set_red(oq["knee_region_q58"], "No")
    set_eff(oq["knee_region_q58"], "No", rule_out=[])
    gate_condition(oa, {"questionId": "knee_region_q1",
                        "values": [FRONT, BELOW, INNER, OUTER, DEEP]})

    # ITBS: outer + no trauma; objective items clinician-only.
    iq2 = qmap(itbs)
    for qid in ("knee_region_q115", "knee_region_q116", "knee_region_q120"):
        iq2[qid]["clinicianOnly"] = True
        iq2[qid]["patientVisible"] = False
        iq2[qid]["category"] = "observation"
    gate_condition(itbs, [
        {"questionId": "knee_region_q1", "values": [OUTER]},
        {"questionId": "knee_region_q2", "values": ["No"]}])

    # Tendinopathy: front (quadriceps) and below (patellar), no trauma,
    # site red first, sitting-pain red flipped, age cap removed.
    add_question(tend, make_q(
        "knee_region_q122", "Where exactly is the pain?",
        [("Bottom tip of the kneecap", True), ("Top of the kneecap", True),
         "Diffuse or somewhere else"]))
    tq = qmap(tend)
    set_red(tq["knee_region_q128"], "No")
    tend["entry_criteria"] = age_entry("Age 15 years and older")
    gate_condition(tend, [
        {"anyOf": [{"questionId": "knee_region_q1", "values": [FRONT]},
                   {"questionId": "knee_region_q1", "values": [BELOW]}]},
        {"questionId": "knee_region_q2", "values": ["No"]}])
    reorder(tend, ["knee_region_q122"] +
            [q["id"] for q in tend["questions"] if q["id"] != "knee_region_q122"])

    gate_condition(pes, {"questionId": "knee_region_q1", "values": [INNER]})
    gate_condition(ocd, {"questionId": "knee_region_q1", "values": [DEEP]})

    # Baker: calf signs demoted to flagged plain, suppressed when the DVT
    # screen already captured them.
    bq = qmap(baker)
    for qid, values in (("knee_region_q194", ["Calf or leg swelling"]),
                        ("knee_region_q195", ["Calf pain without injury"])):
        clear_red(bq[qid])
        set_flag(bq[qid], "Yes",
                 "Calf swelling or pain without injury: possible deep vein thrombosis.")
        add_depends(bq[qid], {"questionId": "knee_dvt_q1", "values": values,
                              "exclude": True})
    gate_condition(baker, {"questionId": "knee_region_q1", "values": [BACK]},
                   preserve_parents=("knee_dvt_q1",))

    # Pes/Baker/ITBS stability effects were backwards.
    for qid in ("knee_region_q160", "knee_region_q204", "knee_region_q120"):
        q = get_q(data, qid)
        set_eff(q, "Yes", increase_likelihood=[],
                rule_out=["Ligament Sprains"])
        set_eff(q, "No", increase_likelihood=["Ligament Sprains"],
                rule_out=[])

    reorder_conditions(data, [
        "Initial Assessment", "Inflammatory / Septic Arthritis",
        "Deep Vein Thrombosis", "Knee Fractures",
        "Patellar Dislocation / Subluxation", "Patellofemoral Pain Syndrome",
        "Meniscus Tears", "Ligament Sprains", "Muscle Strains",
        "Knee Osteoarthritis", "Iliotibial Band Syndrome",
        "Patellar / Quadriceps Tendinopathy", "Pes Anserine Bursitis",
        "Osteochondritis Dissecans", "Baker’s Cyst",
        "General Examination (clinician)"])
    normalize_clinician_questions(data)
    finalize_condition_order(data)
    save("Knee Region.json", data)


def ankle():
    data = load("Ankle Region.json")
    HEEL, SOLE, ANKLE, BONY, FORE = (
        "Heel", "Heel/sole of foot", "Ankle",
        "Bony bump on the side of the ankle", "Forefoot/toes")
    general = cond(data, "General Assessment")
    gq = qmap(general)
    ans(gq["ankle_q1"], FORE)
    add_increase(gq["ankle_q4"], "Anytime", ["OSTEOARTHRITIS"])

    compartment = cond(data, "Foot Compartment Syndrome")
    malleolar = cond(data, "MALLEOLAR FRACTURES OF THE ANKLE")
    calcaneal = cond(data, "CALCANEAL FRACTURES")
    rupture = cond(data, "Achilles Tendon Rupture")
    umbrella = cond(data, "ANKLE LIGAMENT INJURIES")
    acute = cond(data, "Acute Injury of Lateral Ligaments")
    deltoid = cond(data, "Deltoid Ligament Tear")
    tibio = cond(data, "Tears of Inferior Tibiofibular Ligaments")
    recurrent = cond(data, "Recurrent Lateral Instability")
    tendinopathy = cond(data, "Achilles Tendinopathy")
    severs = cond(data, "Traction Apophysitis (Sever’s Disease)")
    bursitis = cond(data, "Calcaneal Bursitis")
    plantar = cond(data, "Plantar Fasciitis")
    ra_fore = cond(data, "RHEUMATOID ARTHRITIS")
    ra_ankle = cond(data, "RA of Ankle and Hindfoot")
    oa = cond(data, "OSTEOARTHRITIS")
    tarsal = cond(data, "Tarsal Tunnel Syndrome")

    # Umbrella is a non-diagnosable screen; sub-conditions diagnose.
    umbrella["is_general"] = True
    for q in umbrella["questions"]:
        clear_red(q)
    for c in (acute, deltoid, tibio, recurrent):
        c["rule_out_before_diagnosis"] = ["MALLEOLAR FRACTURES OF THE ANKLE"]
    calcaneal["rule_out_before_diagnosis"] = ["Foot Compartment Syndrome"]
    calcaneal["observations"] = [
        o for o in calcaneal.get("observations", [])
        if "two-point" not in o.lower() and "passive movement" not in o.lower()]
    set_flag(get_q(data, "ankle_q50"), "No",
             "Cannot turn the foot inward or outward after heel injury: possible compartment syndrome or calcaneal fracture.")
    clear_flag(get_q(data, "ankle_q68"), "Yes")

    # Deltoid prior fibular fracture document red restored. Retained
    # score-only demotions (alternative mechanisms / risk factors):
    # ankle_q38 sports, ankle_q41 anchored fall, ankle_q46 RTA,
    # ankle_q44 osteoporosis. Restoring them as mandatory reds would
    # make fracture undiagnosable for single-mechanism patients.
    set_red(get_q(data, "ankle_q34"), "Yes")
    remove_increase(get_q(data, "ankle_q34"), "Yes", ["Deltoid Ligament Tear"])

    # Entry criteria.
    if not any("Male" in c.get("description", "")
               for c in severs.get("entry_criteria", [])):
        severs["entry_criteria"] = list(severs.get("entry_criteria", [])) + [
            {"type": "sex", "description": "Sex (Male)"}]
    if not any("65" in c.get("description", "")
               for c in bursitis.get("entry_criteria", [])):
        bursitis["entry_criteria"] = [
            {"type": "age", "description": "Age (65 years and older)"}
        ] + list(bursitis.get("entry_criteria", []))

    # Duplicate suppression + deletion.
    delete_question(data, "ankle_q17")
    add_depends(get_q(data, "ankle_q29"),
                {"questionId": "ankle_q43", "values": ["Yes", "No"],
                 "exclude": True})
    for qid, parent, values in [
        ("ankle_q35", "ankle_q28", ["Yes"]),
        ("ankle_q71", "ankle_q3", ["Yes"]),
        ("ankle_q23", "ankle_q5_onset", ["Gradual"]),
    ]:
        q = get_q(data, qid)
        q["suppressedDuplicateCredit"] = True
        add_depends(q, {"questionId": parent, "values": values,
                        "exclude": True})

    # Clinician/patient category hygiene.
    for qid in ("ankle_q20_observation", "ankle_q26", "ankle_q37",
                "ankle_q49", "ankle_q59", "ankle_q65",
                "ankle_q74_observation", "ankle_q80"):
        q = get_q(data, qid)
        q["clinicianOnly"] = True
        q["patientVisible"] = False
        q["category"] = "observation"
    get_q(data, "ankle_q58")["category"] = "inflammation"
    get_q(data, "ankle_q79")["category"] = "history"
    # Bursitis blue observation defining in clinician role only.
    ans(get_q(data, "ankle_q20_observation"), "Yes")["effects"]["optionColor"] = "red"

    # Location gates on every question. Cannot-bear-weight explicitly
    # blocks later sprain/chronic diagnosis in the ankle/bony path.
    cannot = [
        {"questionId": "ankle_q29", "values": ["No"], "exclude": True},
        {"questionId": "ankle_q43", "values": ["No"], "exclude": True},
    ]
    def loc(values):
        return {"questionId": "ankle_q1", "values": values}
    gate_condition(compartment, loc([HEEL, SOLE, ANKLE, BONY, FORE]))
    gate_condition(malleolar, loc([ANKLE, BONY]))
    gate_condition(calcaneal, loc([HEEL, SOLE]))
    gate_condition(rupture, loc([HEEL]))
    gate_condition(umbrella, loc([ANKLE, BONY]),
                   preserve_parents=("ankle_q43",))
    for c in (acute, deltoid, tibio, recurrent, ra_ankle, oa, tarsal):
        values = [ANKLE, BONY]
        if c is ra_ankle:
            values = [ANKLE, BONY, HEEL]
        if c is tarsal:
            values = [ANKLE, BONY, SOLE]
        gate_condition(c, [loc(values)] + cannot,
                       preserve_parents=("ankle_q32", "ankle_q28",
                                         "ankle_q3", "ankle_q5_onset"))
    gate_condition(tendinopathy, loc([HEEL]))
    gate_condition(severs, loc([HEEL]))
    gate_condition(bursitis, loc([HEEL]))
    gate_condition(plantar, loc([HEEL, SOLE]),
                   preserve_parents=("ankle_q5_onset",))
    gate_condition(ra_fore, loc([FORE]))

    reorder(malleolar, ["ankle_q43", "ankle_q42", "ankle_q39", "ankle_q38",
                        "ankle_q41", "ankle_q40"])
    reorder(tibio, ["ankle_q35", "ankle_q37", "ankle_q36"])
    reorder_conditions(data, [
        "General Assessment", "Foot Compartment Syndrome",
        "MALLEOLAR FRACTURES OF THE ANKLE", "CALCANEAL FRACTURES",
        "Achilles Tendon Rupture", "ANKLE LIGAMENT INJURIES",
        "Acute Injury of Lateral Ligaments", "Deltoid Ligament Tear",
        "Tears of Inferior Tibiofibular Ligaments",
        "Recurrent Lateral Instability", "Achilles Tendinopathy",
        "Traction Apophysitis (Sever’s Disease)", "Calcaneal Bursitis",
        "Plantar Fasciitis", "RHEUMATOID ARTHRITIS",
        "RA of Ankle and Hindfoot", "OSTEOARTHRITIS",
        "Tarsal Tunnel Syndrome", "General Examination (clinician)"])
    normalize_clinician_questions(data)
    finalize_condition_order(data)
    save("Ankle Region.json", data)


def wrist():
    data = load("Wrist Region.json")
    PALM = "Palm side of wrist/hand"
    BACK = "Back of hand/wrist"
    MEDIAN = "Thumb, index, middle, and thumb-side half of ring finger"
    WHOLE = "Whole hand"
    THUMB = "Thumb side of wrist"
    LITTLE = "Little-finger side of wrist"
    HOLLOW = "Hollow at base of thumb"
    MIDDLE = "Middle of back of wrist"
    FOREARM = "Back of forearm on thumb side, above wrist"
    ALL_LOC = [PALM, BACK, MEDIAN, WHOLE, THUMB, LITTLE, HOLLOW, MIDDLE,
               FOREARM]

    initial = cond(data, "Initial Assessment")
    cts = cond(data, "Carpal Tunnel Syndrome")
    deq = cond(data, "De Quervain's Tenosynovitis")
    sprain = cond(data, "Wrist Sprain")
    tfcc = cond(data, "TFCC Injury")
    ganglion = cond(data, "Ganglion Cyst")
    scaphoid = cond(data, "Scaphoid Fracture")
    intersection = cond(data, "Intersection Syndrome")
    kienbock = cond(data, "Kienbock's Disease")

    # New location options + scaphoid probe must not be pre-ruled-out.
    q1 = get_q(data, "wrist_region_q1")
    q1["help"] = (
        "Palm side = the side your palm is on. Back of hand/wrist = the "
        "opposite side. Hollow at base of thumb = the dip on the back of "
        "the wrist at the base of the thumb. Middle of back of wrist = "
        "the centre of the back of the wrist. Back of forearm on thumb "
        "side, above wrist = a few centimetres above the wrist.")
    new_locations = {
        HOLLOW: (["Scaphoid Fracture", "De Quervain's Tenosynovitis",
                  "Wrist Sprain", "Ganglion Cyst"],
                 ["Carpal Tunnel Syndrome", "TFCC Injury",
                  "Intersection Syndrome", "Kienbock's Disease"]),
        MIDDLE: (["Kienbock's Disease", "Ganglion Cyst", "Wrist Sprain",
                  "Scaphoid Fracture"],
                 ["Carpal Tunnel Syndrome", "De Quervain's Tenosynovitis",
                  "TFCC Injury", "Intersection Syndrome"]),
        FOREARM: (["Intersection Syndrome"],
                  ["Carpal Tunnel Syndrome", "De Quervain's Tenosynovitis",
                   "Wrist Sprain", "TFCC Injury", "Ganglion Cyst",
                   "Scaphoid Fracture", "Kienbock's Disease"]),
    }
    for value, (inc, out) in new_locations.items():
        set_eff(q1, value, increase_likelihood=inc, rule_out=out)
    for a in q1["answers"]:
        eff = a.setdefault("effects", blank_effects())
        if a["value"] != LITTLE:
            eff["rule_out"] = [n for n in (eff.get("rule_out") or [])
                               if n != "Scaphoid Fracture"]
        if a["value"] in (LITTLE, PALM, WHOLE):
            add_increase(q1, a["value"], ["Ulnar Nerve Entrapment at Wrist"])

    # Scaphoid screen before earlier terminations.
    for c in (cts, deq, sprain, ganglion):
        c["rule_out_before_diagnosis"] = ["Scaphoid Fracture"]

    # Defining-set fixes: swelling demoted, key signs promoted/added.
    delete_question(data, "wrist_region_q22")
    add_question(deq, yes_no(
        "wrist_deq_self_tenderness_q",
        "Press on the bony point at the base of your thumb on the wrist. Is it tender?",
        "Yes"), before="wrist_region_q18")
    clear_red(get_q(data, "wrist_region_q18"))
    add_increase(get_q(data, "wrist_region_q18"), "Yes",
                 ["De Quervain's Tenosynovitis"])
    set_red(get_q(data, "wrist_region_q25b"), "Sharp at first, then aching")
    clear_red(get_q(data, "wrist_region_q26"))
    add_increase(get_q(data, "wrist_region_q26"), "Yes", ["Wrist Sprain"])
    add_question(tfcc, yes_no(
        "wrist_tfcc_press_q",
        "Does pushing up from a chair using your hands hurt the little-finger side of the wrist?",
        "Yes"), before="wrist_region_q36")
    add_question(scaphoid, yes_no(
        "wrist_scaph_self_snuffbox_q",
        "Press into the hollow at the base of your thumb on the back of the wrist. Is it tender?",
        "Yes"), before="wrist_region_q65")
    clear_red(get_q(data, "wrist_region_q65"))
    add_increase(get_q(data, "wrist_region_q65"), "Yes", ["Scaphoid Fracture"])
    get_q(data, "wrist_region_q63")["question"] = (
        "Did the pain start after the fall, even if it was mild at first?")
    set_flag(get_q(data, "wrist_region_q66"), "Yes",
             "Late presentation after a wrist injury raises the risk of scaphoid non-union and needs prompt assessment.")
    add_question(intersection, yes_no(
        "wrist_int_self_tenderness_q",
        "Is the tender spot a few centimetres above the wrist, on the thumb side of the back of the forearm?",
        "Yes"), before="wrist_region_q55")
    set_red(get_q(data, "wrist_region_q74b"), "Using or loading the wrist")
    clear_flag(get_q(data, "wrist_region_q75"), "Yes")
    get_q(data, "wrist_region_q47")["question"] = (
        "Clinician: Is there a lump or swelling on the wrist?")

    # Duplicate trauma suppression; q62 itself is never suppressed.
    add_depends(get_q(data, "wrist_region_q12"),
                {"questionId": "wrist_region_q7", "values": ["Yes"]})
    for qid in ("wrist_region_q60",):
        add_depends(get_q(data, qid),
                    {"questionId": "wrist_region_q62", "values": ["Yes", "No"],
                     "exclude": True})
        add_depends(get_q(data, qid),
                    {"questionId": "wrist_region_q24",
                     "values": ["Yes", "Fall on outstretched hand", "No trauma"],
                     "exclude": True})
    for qid in ("wrist_region_q46", "wrist_region_q34"):
        add_depends(get_q(data, qid),
                    {"questionId": "wrist_region_q24",
                     "values": ["Yes", "Fall on outstretched hand", "No trauma"],
                     "exclude": True})
    for v in ("Yes", "Fall on outstretched hand"):
        add_increase(get_q(data, "wrist_region_q24"), v, ["TFCC Injury"])

    # New fallback conditions (not in client document; clinician sign-off
    # needed on wording, flagged in report).
    ulnar = ensure_condition(
        data, "Ulnar Nerve Entrapment at Wrist",
        tests=["Froment's Sign", "Tinel's Sign at Guyon Canal"], entry=[])
    if "wrist_uln_q1" not in qmap(ulnar):
        ulnar["questions"] = [
            yes_no("wrist_uln_q1",
                   "Do you have tingling or numbness in the little finger and the little-finger half of the ring finger?",
                   "Yes", category="neurological"),
            yes_no("wrist_uln_q2",
                   "Do you have weak pinch or grip, or drop objects?", None),
            yes_no("wrist_uln_q3",
                   "Is it worse with pressure on the palm side of the wrist, such as handlebars, tools, or leaning?",
                   None),
            clinician_q("wrist_uln_q5",
                        "Clinician: Is there hypothenar wasting or weak finger spreading?",
                        "Ulnar Nerve Entrapment at Wrist"),
            yes_no("wrist_uln_q4",
                   "Do the thumb, index and middle fingers feel normal while the little-finger side is affected?",
                   "Yes", category="neurological"),
        ]
        for qid in ("wrist_uln_q2", "wrist_uln_q3"):
            add_increase(get_q(data, qid), "Yes",
                         ["Ulnar Nerve Entrapment at Wrist"])
    oa = ensure_condition(
        data, "Wrist Osteoarthritis", tests=["Wrist X-ray"],
        entry=age_entry("Age 50 years and older"))
    if "wrist_oa_q1" not in qmap(oa):
        oa["questions"] = [
            make_q("wrist_oa_q1", "How did this wrist pain first begin?",
                   ["Gradual", "Sudden"], category="onset"),
            make_q("wrist_oa_q2", "How long does morning stiffness in the wrist last?",
                   [("Less than 30 minutes", True), "30 minutes or more",
                    "No morning stiffness"], category="stiffness"),
            yes_no("wrist_oa_q3",
                   "Is the pain worse when loading the wrist and easier with rest?",
                   None),
            clinician_q("wrist_oa_q5",
                        "Clinician: Is there bony enlargement or crepitus on movement?",
                        "Wrist Osteoarthritis"),
            yes_no("wrist_oa_q4",
                   "Is there bony swelling or creaking or grating in the wrist?",
                   "Yes"),
        ]
        add_increase(get_q(data, "wrist_oa_q1"), "Gradual",
                     ["Wrist Osteoarthritis"])
        add_increase(get_q(data, "wrist_oa_q3"), "Yes",
                     ["Wrist Osteoarthritis"])
    infl = ensure_condition(
        data, "Inflammatory Arthritis",
        tests=["Blood Tests for Inflammation", "Wrist X-ray"], entry=[])
    if "wrist_inf_q1" not in qmap(infl):
        infl["questions"] = [
            make_q("wrist_inf_q1", "How long does morning stiffness in your hands and wrists last?",
                   [("45 minutes or more", True), "Less than 45 minutes",
                    "No morning stiffness"], category="stiffness"),
            yes_no("wrist_inf_q2",
                   "Are both wrists or hands affected in a similar way?", None),
            yes_no("wrist_inf_q3",
                   "Does stiffness ease as the day goes on or with movement?",
                   None),
            yes_no("wrist_inf_q4",
                   "Is the wrist hot, red and severely painful, with fever?",
                   None),
            clinician_q("wrist_inf_q6",
                        "Clinician: Is there soft synovial swelling or warmth over the wrist?",
                        "Inflammatory Arthritis"),
            yes_no("wrist_inf_q5",
                   "Are several other joints swollen or painful?", "Yes"),
        ]
        for qid in ("wrist_inf_q2", "wrist_inf_q3"):
            add_increase(get_q(data, qid), "Yes", ["Inflammatory Arthritis"])
        set_flag(get_q(data, "wrist_inf_q4"), "Yes",
                 "A hot, red, severely painful wrist with fever needs urgent medical assessment.")

    get_q(data, "wrist_oa_q1")["question"] = (
        "How did this wrist pain first begin?")
    get_q(data, "wrist_oa_q2")["question"] = (
        "How long does morning stiffness in the wrist last?")
    get_q(data, "wrist_inf_q1")["question"] = (
        "How long does morning stiffness in your hands and wrists last?")

    # Age bands, soft only.
    cts["entry_criteria"] = age_entry("Age 30 years and older",
                                      "Age below 61 years")
    deq["entry_criteria"] = age_entry("Age 30 years and older",
                                      "Age below 51 years")
    tfcc["entry_criteria"] = age_entry("Age 20 years and older")
    ganglion["entry_criteria"] = age_entry("Age 15 years and older",
                                           "Age below 41 years")
    scaphoid["entry_criteria"] = age_entry("Age 15 years and older")
    intersection["entry_criteria"] = age_entry("Age 20 years and older",
                                               "Age below 51 years")
    kienbock["entry_criteria"] = age_entry("Age 20 years and older",
                                           "Age below 41 years")

    def loc(values):
        return {"questionId": "wrist_region_q1", "values": values}
    gate_condition(cts, loc([PALM, MEDIAN, WHOLE]),
                   preserve_parents=("wrist_region_q7",))
    gate_condition(deq, loc([THUMB, HOLLOW]))
    gate_condition(sprain, loc([WHOLE, BACK, LITTLE, HOLLOW, MIDDLE]))
    gate_condition(tfcc, loc([LITTLE]),
                   preserve_parents=("wrist_region_q24",))
    gate_condition(ganglion, loc([BACK, PALM, MIDDLE, HOLLOW]),
                   preserve_parents=("wrist_region_q42", "wrist_region_q24"))
    gate_condition(scaphoid, loc([THUMB, WHOLE, PALM, BACK, HOLLOW, MIDDLE]))
    gate_condition(intersection, loc([BACK, THUMB, FOREARM]),
                   preserve_parents=("wrist_region_q62", "wrist_region_q24"))
    gate_condition(kienbock, loc([BACK, MIDDLE]))
    gate_condition(ulnar, loc([LITTLE, PALM, WHOLE]))
    gate_condition(oa, loc(ALL_LOC))
    gate_condition(infl, loc(ALL_LOC))

    reorder_conditions(data, [
        "Initial Assessment", "Carpal Tunnel Syndrome",
        "De Quervain's Tenosynovitis", "Wrist Sprain", "TFCC Injury",
        "Ganglion Cyst", "Scaphoid Fracture", "Intersection Syndrome",
        "Kienbock's Disease", "Ulnar Nerve Entrapment at Wrist",
        "Wrist Osteoarthritis", "Inflammatory Arthritis",
        "General Examination (clinician)"])
    normalize_clinician_questions(data)
    finalize_condition_order(data)
    save("Wrist Region.json", data)


# __REGION_FUNCTIONS__


if __name__ == "__main__":
    import sys
    regions = sys.argv[1:] or ["cervical", "lumbar", "knee", "ankle",
                               "wrist", "hip", "shoulder"]
    for name in regions:
        globals()[name]()
    print("region fixes applied:", ", ".join(regions))

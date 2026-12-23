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


def save(name, data, extracted_at="2026-12-23T08:00:00.000Z"):
    data["extracted_at"] = extracted_at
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


def normalize_clinician_questions(data, add_increases=True):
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
                if ans(q, v).get("effects", {}).get("rule_out") or not add_increases:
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
    # Scaphoid duplicates of sprain answers already given: trauma,
    # movement-aggravation and swelling are asked once, then carried over.
    for qid, twin, mapping in (
        ("wrist_region_q62", "wrist_region_q24",
         {"Yes": "Yes", "Fall on outstretched hand": "Yes"}),
        ("wrist_region_q64", "wrist_region_q27",
         {"Yes": "Wrist movement or gripping", "No": "No change"}),
        ("wrist_region_q65", "wrist_region_q26", {"Yes": "Yes"}),
    ):
        q = get_q(data, qid)
        q["duplicateOf"] = twin
        if mapping:
            q["duplicateAnswerMap"] = mapping
    save("Wrist Region.json", data, "2026-12-23T11:00:00.000Z")


def hip():
    data = load("Hip Region.json")
    GROIN = "Groin or front of the hip"
    SIDE = "Side of the hip"
    BUTTOCK = "Buttock"
    FRONT_SNAP = "Front of the hip with snapping or clicking"
    DEEP = "Deep in the groin"
    initial = cond(data, "Initial Assessment")
    oa = cond(data, "Hip Osteoarthritis")
    gtps = cond(data, "Greater Trochanteric Pain Syndrome")
    fai = cond(data, "Femoroacetabular Impingement")
    labral = cond(data, "Hip Labral Tear")
    avn = cond(data, "Avascular Necrosis")
    snapping = cond(data, "Snapping Hip Syndrome")

    # Red-flag screen for every location, before any condition can end.
    if "hip_region_q103" not in qmap(initial):
        q103 = yes_no("hip_region_q103",
                      "Have you recently had a fall, trauma or injury to the hip?",
                      None, category="history")
        initial["questions"].append(q103)
    q103 = get_q(data, "hip_region_q103")
    clear_red(q103)
    set_flag(q103, "Yes",
             "Recent fall, trauma or injury to the hip: rule out fracture.")
    set_eff(q103, "Yes", rule_out=["Hip Osteoarthritis",
                                   "Greater Trochanteric Pain Syndrome"])
    for qid in ("hip_region_q23", "hip_region_q24", "hip_region_q26",
                "hip_region_q59", "hip_region_q27", "hip_region_q25",
                "hip_region_q28"):
        move_question(data, qid, "Initial Assessment")
    for q in initial["questions"]:
        q["mandatory"] = True
        q["patientVisible"] = True
        q.pop("dependsOn", None)
        clear_red(q)
    reorder(initial, ["hip_region_q1", "hip_region_q103", "hip_region_q23",
                      "hip_region_q24", "hip_region_q26", "hip_region_q59",
                      "hip_region_q27", "hip_region_q25", "hip_region_q28"])

    # Duplicate screen/trauma questions deleted; screen replaces them.
    for qid in ("hip_region_q45", "hip_region_q46", "hip_region_q60",
                "hip_region_q71", "hip_region_q72", "hip_region_q87",
                "hip_region_q89", "hip_region_q101", "hip_region_q102",
                "hip_region_q2", "hip_region_q30"):
        delete_question(data, qid)

    # Inverted / invented reds fixed. Radiation reds stay OA/GTPS/AVN/snapping.
    set_red(get_q(data, "hip_region_q17"), "Yes")
    # Weak OA reds demoted to plain supportive answers: sleep disturbed
    # (document: advanced OA or red flag), previous injury (predisposing)
    # and clicking (document: rule out labral pathology). A non-red answer
    # on any of these used to exit the OA block before instability was
    # asked, so a textbook OA pattern never named OA. Clicking Yes instead
    # triggers a conditional labral rule-out before OA is named.
    for qid in ("hip_region_q10", "hip_region_q12", "hip_region_q16"):
        clear_red(get_q(data, qid))
    oa["rule_out_before_diagnosis"] = [{
        "condition": "Hip Labral Tear",
        "when": {"questionId": "hip_region_q16", "values": ["Yes"]},
    }]
    # Instability is patient history: ask before clinician objective items.
    reorder(oa, ["hip_region_q3", "hip_region_q4", "hip_region_q5",
                 "hip_region_q6", "hip_region_q6b", "hip_region_q7",
                 "hip_region_q8", "hip_region_q9", "hip_region_q10",
                 "hip_region_q11", "hip_region_q12", "hip_region_q13",
                 "hip_region_q14", "hip_region_q15", "hip_region_q16",
                 "hip_region_q17", "hip_region_q18", "hip_region_q19",
                 "hip_region_q20", "hip_region_q21", "hip_region_q22"])
    # Duplicate gates: onset/description/aggravator/relief/clicking/
    # instability/radiation are asked once (OA block on groin/buttock
    # routes); FAI, labral and AVN twins carry the answer over with
    # wording translated, instead of re-asking contradictory gates.
    for qid, twin, mapping in (
        ("hip_region_q48", "hip_region_q3",
         {"Gradually, without a clear cause": "Gradually, with activity",
          "Sudden": "Sudden"}),
        ("hip_region_q49", "hip_region_q4",
         {"Dull, aching": "Dull", "Sharp": "Sharp or deep"}),
        ("hip_region_q50", "hip_region_q5",
         {"Walking, weight-bearing, stairs": "Walking"}),
        ("hip_region_q51", "hip_region_q6", None),
        ("hip_region_q52", "hip_region_q16", None),
        ("hip_region_q54", "hip_region_q11", None),
        ("hip_region_q62", "hip_region_q3",
         {"Gradually, without a clear cause": "Gradual",
          "Sudden": "Sudden or with twisting injury"}),
        ("hip_region_q63", "hip_region_q4",
         {"Dull, aching": "Dull", "Sharp": "Sharp, catching"}),
        ("hip_region_q64", "hip_region_q16", None),
        ("hip_region_q65", "hip_region_q5",
         {"Walking, weight-bearing, stairs": "Walking"}),
        ("hip_region_q66", "hip_region_q17", None),
        ("hip_region_q68", "hip_region_q11", None),
        ("hip_region_q67", "hip_region_q6", None),
        ("hip_region_q74", "hip_region_q3",
         {"Gradually, without a clear cause": "Gradual, progressive",
          "Sudden": "Sudden"}),
        ("hip_region_q75", "hip_region_q4",
         {"Dull, aching": "Deep, aching", "Sharp": "Sharp"}),
        ("hip_region_q76", "hip_region_q5",
         {"Walking, weight-bearing, stairs": "Weight-bearing",
          "Rest": "Rest"}),
        ("hip_region_q77", "hip_region_q6", None),
        ("hip_region_q82", "hip_region_q8", None),
        ("hip_region_q83", "hip_region_q11", None),
    ):
        q = get_q(data, qid)
        q["duplicateOf"] = twin
        if mapping:
            q["duplicateAnswerMap"] = mapping
    clear_red(get_q(data, "hip_region_q54"))
    clear_red(get_q(data, "hip_region_q68"))
    loc_q = get_q(data, "hip_region_q91_location")
    for a in loc_q["answers"]:
        a["effects"]["optionColor"] = (
            "red" if a["value"] in ("Front of the hip", "Side of the hip")
            else None)
    # No likelihood nudges in hip: unasked labral must never surface.
    for qid, value in (("hip_region_q16", "Yes"),
                       ("hip_region_q91_location", "Deep in the groin, with clicking"),
                       ("hip_region_q99", "Yes")):
        remove_increase(get_q(data, qid), value)

    # Differential jumps to the condition the answer points at.
    set_eff(get_q(data, "hip_region_q33"), "deep bending/squatting",
            next_questions=["hip_region_q48"])
    set_eff(loc_q, "Deep in the groin, with clicking",
            next_questions=["hip_region_q62"])
    set_eff(get_q(data, "hip_region_q95"), "Yes",
            next_questions=["hip_region_q62"])
    set_eff(get_q(data, "hip_region_q94"), "Deep bending or pivoting",
            next_questions=["hip_region_q62"])

    def loc(values):
        return {"questionId": "hip_region_q1", "values": values}
    gate_condition(oa, loc([GROIN, BUTTOCK]))
    gate_condition(gtps, loc([SIDE]))
    gate_condition(fai, {"anyOf": [
        loc([GROIN]),
        {"questionId": "hip_region_q33", "values": ["deep bending/squatting"]}]},
        preserve_parents=("hip_region_q11",))
    # FAI radiation suppressed when OA already answered it.
    add_depends(get_q(data, "hip_region_q54"),
                {"questionId": "hip_region_q11", "values": ["Yes", "No"],
                 "exclude": True})
    gate_condition(labral, {"anyOf": [
        loc([DEEP]),
        {"questionId": "hip_region_q16", "values": ["Yes"]},
        {"questionId": "hip_region_q52", "values": ["Yes"]},
        {"questionId": "hip_region_q91_location",
         "values": ["Deep in the groin, with clicking"]},
        {"questionId": "hip_region_q95", "values": ["Yes"]},
        {"questionId": "hip_region_q94", "values": ["Deep bending or pivoting"]},
        {"questionId": "hip_region_q3", "values": ["Sudden"]},
        {"questionId": "hip_region_q4", "values": ["Sharp"]}]})
    gate_condition(avn, loc([DEEP, BUTTOCK]))
    gate_condition(snapping, loc([FRONT_SNAP, SIDE]))

    oa["entry_criteria"] = age_entry("Age 46 years and older")
    gate_q = get_q(data, "hip_general_exam_gate")
    gate_q["question"] = ("Clinician: Record the general examination "
                          "(pain score, myotome, dermatome)?")

    reorder(snapping, ["hip_region_q91_location", "hip_region_q91",
                       "hip_region_q92", "hip_region_q93", "hip_region_q94",
                       "hip_region_q95", "hip_region_q96", "hip_region_q97",
                       "hip_region_q98", "hip_region_q99", "hip_region_q100"])
    reorder_conditions(data, [
        "Initial Assessment", "Hip Osteoarthritis",
        "Greater Trochanteric Pain Syndrome", "Femoroacetabular Impingement",
        "Hip Labral Tear", "Avascular Necrosis", "Snapping Hip Syndrome",
        "General Examination (clinician)"])
    normalize_clinician_questions(data, add_increases=False)
    # Zero increase/decrease anywhere in hip.
    for c in data["conditions"]:
        for q in c["questions"]:
            for a in q["answers"]:
                a["effects"]["increase_likelihood"] = []
                a["effects"]["decrease_likelihood"] = []
    finalize_condition_order(data)
    save("Hip Region.json", data, "2026-12-23T10:00:00.000Z")


def shoulder():
    data = load("Shoulder Region.json")
    NECK = "Neck"
    NECK_SH = "Neck and shoulder region"
    SHOULDER = "Shoulder"
    COLLAR = "Collarbone area"
    initial = cond(data, "Initial Assessment")
    clavicle = cond(data, "Clavicle Fracture")
    sis = cond(data, "Shoulder Impingement Syndrome")
    subacute = cond(data, "Subacute tendinitis OR Painfularc syndrome")
    chronic = cond(data, "Chronic Tendinitis")
    cuff = cond(data, "Cuff Disruption")
    calcific = cond(data, "CALCIFIC TENDINITIS")
    bicipital = cond(data, "Bicipital Tendinitis")
    rupture = cond(data, "Biceps Tendon Rupture")
    hourglass = cond(data, "Hourglass Biceps")
    slap = cond(data, "SLAP Lesion")
    adhesive = cond(data, "Adhesive Capsulitis")
    sublux = cond(data, "RECURRENT SHOULDER SUBLUXATION")
    ra = cond(data, "RHEUMATOID ARTHRITIS")
    oa = cond(data, "OSTEOARTHRITIS")

    # --- Initial screen: late red flags first, all plain.
    q1 = get_q(data, "shoulder_q1")
    for value in (NECK, NECK_SH, SHOULDER, COLLAR):
        a = ans(q1, value)
        a["effects"] = blank_effects()
    # Keep document order Neck, Neck+shoulder, Shoulder, Collarbone.
    order = {v: i for i, v in enumerate([NECK, NECK_SH, SHOULDER, COLLAR])}
    q1["answers"].sort(key=lambda a: order[a["value"]])
    add_increase(q1, NECK_SH, ["Shoulder Impingement Syndrome"])
    add_increase(q1, SHOULDER, ["Shoulder Impingement Syndrome",
                                "Clavicle Fracture"])
    add_increase(q1, COLLAR, ["Clavicle Fracture"])
    ans(q1, NECK)["effects"]["notes"] = "Consider cervical referral."

    q2 = get_q(data, "shoulder_q2")
    q2["category"] = "history"
    q2["mandatory"] = True
    clear_red(q2)
    add_increase(q2, "Yes", ["Clavicle Fracture", "Cuff Disruption",
                             "SLAP Lesion"])
    set_flag(q2, "Yes", "Recent fall or injury to the shoulder area.")

    # Fever moved from RA into the screen.
    if find_q(data, "shoulder_initial_fever")[1] is None:
        fever = move_question(data, "shoulder_q42", "Initial Assessment")
        fever["id"] = "shoulder_initial_fever"
    fever = get_q(data, "shoulder_initial_fever")
    clear_red(fever)
    fever.pop("dependsOn", None)
    add_increase(fever, "Yes", ["RHEUMATOID ARTHRITIS"])
    set_flag(fever, "Yes",
             "Fever with shoulder pain: consider infection or inflammatory cause.")

    # Deformity moved from clavicle into the screen.
    deformity = move_question(data, "shoulder_q14", "Initial Assessment")
    deformity["question"] = ("Is there a bump or obvious deformity around "
                             "the collarbone or shoulder?")
    clear_red(deformity)
    deformity.pop("dependsOn", None)
    add_increase(deformity, "Yes", ["Clavicle Fracture"])
    set_flag(deformity, "Yes", "Bump or deformity around collarbone or shoulder.")

    q4 = get_q(data, "shoulder_q4")
    clear_red(q4)
    set_flag(q4, "Yes", "Tingling or unusual sensations: consider nerve or cervical cause.")

    if "shoulder_initial_cannot_lift" not in qmap(initial):
        cannot = yes_no(
            "shoulder_initial_cannot_lift",
            "Are you unable to lift or move the arm at all, especially after an injury?",
            None)
        initial["questions"].append(cannot)
    cannot = get_q(data, "shoulder_initial_cannot_lift")
    clear_red(cannot)
    add_increase(cannot, "Yes", ["Cuff Disruption", "Clavicle Fracture"])
    set_flag(cannot, "Yes", "Unable to lift or move the arm at all.")

    q3 = get_q(data, "shoulder_q3")
    q3["mandatory"] = True
    clear_red(q3)
    add_increase(q3, "Sudden", ["Clavicle Fracture", "Cuff Disruption",
                                "SLAP Lesion"])
    add_increase(q3, "Gradual", ["CALCIFIC TENDINITIS", "Adhesive Capsulitis",
                                 "OSTEOARTHRITIS"])

    if "shoulder_initial_duration" not in qmap(initial):
        duration = make_q(
            "shoulder_initial_duration", "How long have you had this pain?",
            ["Less than 6 weeks", "6 to less than 12 weeks",
             "12 weeks or more"], category="temporal", mandatory=True)
        initial["questions"].append(duration)
    get_q(data, "shoulder_initial_duration")["mandatory"] = True

    delete_question(data, "shoulder_q7")
    for qid, inc in [
        ("shoulder_q5", ["RHEUMATOID ARTHRITIS", "Clavicle Fracture"]),
        ("shoulder_q12", ["Clavicle Fracture", "Biceps Tendon Rupture"]),
        ("shoulder_q6", ["RECURRENT SHOULDER SUBLUXATION", "Clavicle Fracture"]),
        ("shoulder_q8", ["Clavicle Fracture", "Shoulder Impingement Syndrome",
                         "Hourglass Biceps"]),
        ("shoulder_q10", ["Shoulder Impingement Syndrome",
                          "Adhesive Capsulitis", "OSTEOARTHRITIS",
                          "CALCIFIC TENDINITIS"]),
    ]:
        q = get_q(data, qid)
        clear_red(q)
        q.pop("dependsOn", None)
        add_increase(q, "Yes", inc)
    for qid in ("shoulder_q9", "shoulder_q13"):
        q = get_q(data, qid)
        q["clinicianOnly"] = True
        q["patientVisible"] = False
        clear_red(q)
    get_q(data, "shoulder_q9")["category"] = "observation"

    # Pathological clavicle workup for collarbone pain without trauma.
    if "shoulder_clavicle_pathological" not in qmap(initial):
        patho = clinician_q(
            "shoulder_clavicle_pathological",
            "Clinician: Collarbone pain without trauma. Consider blood work, calcium and vitamin D for pathological cause.",
            "Clavicle Fracture")
        patho["dependsOn"] = [
            {"questionId": "shoulder_q1", "values": [COLLAR]},
            {"questionId": "shoulder_q2", "values": ["No"]}]
        initial["questions"].append(patho)

    reorder(initial, [
        "shoulder_q1", "shoulder_q2", "shoulder_initial_fever",
        "shoulder_q14", "shoulder_q4", "shoulder_initial_cannot_lift",
        "shoulder_q3", "shoulder_initial_duration", "shoulder_q5",
        "shoulder_q12", "shoulder_q6", "shoulder_q8", "shoulder_q10",
        "shoulder_q9", "shoulder_q13", "shoulder_clin_spurling",
        "shoulder_clavicle_pathological"])

    # --- Clavicle: trauma gate, sole patient red is trauma confirm.
    delete_question(data, "shoulder_clavicle_lift")
    site = get_q(data, "shoulder_clavicle_site")
    clear_red(site)
    add_increase(site, "Yes", ["Clavicle Fracture"])
    if "shoulder_clavicle_trauma_confirm" not in qmap(clavicle):
        clavicle["questions"].append(yes_no(
            "shoulder_clavicle_trauma_confirm",
            "Did this start with a fall or injury to the collarbone or shoulder?",
            "Yes", category="history"))
    gate_condition(clavicle, [
        {"questionId": "shoulder_q1", "values": [COLLAR, SHOULDER]},
        {"questionId": "shoulder_q2", "values": ["Yes"]}])
    reorder(clavicle, ["shoulder_clavicle_site", "shoulder_clin_collarbone",
                       "shoulder_clavicle_trauma_confirm"])

    # --- SIS: narrow gate, document aggravators, q20 patient red.
    sis_gate = [{"questionId": "shoulder_q1", "values": [NECK_SH, SHOULDER]},
                {"questionId": "shoulder_q4", "values": ["No"]}]
    aggravators = [
        ("shoulder_sis_flexion", "Does lifting your arm forward make the pain worse?"),
        ("shoulder_sis_internal_rotation", "Does turning your arm inward make the pain worse?"),
        ("shoulder_sis_abduction", "Does lifting your arm out to the side make the pain worse?"),
        ("shoulder_sis_sleeping_side", "Does sleeping on the affected side make the pain worse?"),
    ]
    for qid, text in aggravators:
        if qid not in qmap(sis):
            sis["questions"].append(yes_no(qid, text, "Yes"))
    if "shoulder_sis_mechanism" not in qmap(sis):
        mech = yes_no(
            "shoulder_sis_mechanism",
            "Did it start with a sudden movement lifting the arm out, up, or turning it outward?",
            None, category="history")
        sis["questions"].append(mech)
    mech = get_q(data, "shoulder_sis_mechanism")
    clear_red(mech)
    add_increase(mech, "Yes", ["Shoulder Impingement Syndrome"])
    q20 = get_q(data, "shoulder_q20")
    q20.pop("clinicianOnly", None)
    q20["patientVisible"] = True
    q20["category"] = "general"
    q20["question"] = ("Is the pain in the front or outer part of "
                       "the shoulder?")
    set_red(q20, "Yes")
    for qid, text in [
        ("shoulder_sis_clin_arc", "Clinician: Painful arc on active abduction?"),
        ("shoulder_sis_clin_neer", "Clinician: Neer impingement sign positive?"),
        ("shoulder_sis_clin_hawkins", "Clinician: Hawkins-Kennedy test positive?"),
        ("shoulder_sis_clin_jobe", "Clinician: Jobe test positive?"),
    ]:
        if qid not in qmap(sis):
            sis["questions"].append(clinician_q(
                qid, text, "Shoulder Impingement Syndrome",
                category="special-test"))
    gate_condition(sis, sis_gate, preserve_parents=("shoulder_q3",))
    add_depends(mech, {"questionId": "shoulder_q3", "values": ["Sudden"]})
    reorder(sis, ["shoulder_sis_mechanism", "shoulder_q17",
                  "shoulder_sis_flexion", "shoulder_sis_internal_rotation",
                  "shoulder_sis_abduction", "shoulder_sis_sleeping_side",
                  "shoulder_q21", "shoulder_q22", "shoulder_q20",
                  "shoulder_sis_clin_arc", "shoulder_sis_clin_neer",
                  "shoulder_sis_clin_hawkins", "shoulder_sis_clin_jobe",
                  "shoulder_q23"])

    # --- Bursitis: passive-movement route (provisional, clinician sign-off).
    bursitis = ensure_condition(
        data, "Subacromial Bursitis",
        tests=["Ultrasound or MRI if diagnosis uncertain"], entry=[])
    if "shoulder_bursitis_passive" not in qmap(bursitis):
        bursitis["questions"] = [
            yes_no("shoulder_bursitis_passive",
                   "Is the pain mainly felt when someone else moves your arm for you?",
                   "Yes"),
            yes_no("shoulder_bursitis_site",
                   "Is the bursitis pain in the front or outer part of the shoulder?",
                   "Yes"),
        ]
    gate_condition(bursitis,
                   {"questionId": "shoulder_q22", "values": ["Passive"]})

    # --- Subacute / chronic duration gates.
    delete_question(data, "shoulder_q24_duration")
    arc = get_q(data, "shoulder_q24_arc")
    clear_red(arc)
    add_increase(arc, "Yes", ["Subacute tendinitis OR Painfularc syndrome"])
    gate_condition(subacute, {"questionId": "shoulder_initial_duration",
                              "values": ["6 to less than 12 weeks"]})
    reorder(subacute, ["shoulder_q24_arc", "shoulder_q25", "shoulder_q24"])
    chronic["entry_criteria"] = age_entry("Age 40 years and older",
                                          "Age below 51 years")
    move_question(data, "shoulder_q28", "Bicipital Tendinitis")
    gate_condition(chronic, {"questionId": "shoulder_initial_duration",
                             "values": ["12 weeks or more"]})
    reorder(chronic, ["shoulder_q26", "shoulder_q27"])

    # --- Bicipital: no patient reds, co-existing suspicion only.
    for qid in ("shoulder_biceps_front_pain", "shoulder_biceps_lift_pain"):
        q = get_q(data, qid)
        clear_red(q)
        add_increase(q, "Yes", ["Bicipital Tendinitis"])
    add_depends(get_q(data, "shoulder_biceps_lift_pain"),
                {"questionId": "shoulder_biceps_front_pain",
                 "values": ["Yes"]})
    for qid, text in [
        ("shoulder_bicipital_clin_speed", "Clinician: Speed test positive?"),
        ("shoulder_bicipital_clin_yergason", "Clinician: Yergason test positive?"),
    ]:
        if qid not in qmap(bicipital):
            bicipital["questions"].append(clinician_q(
                qid, text, "Bicipital Tendinitis", category="special-test"))
    reorder(bicipital, ["shoulder_biceps_front_pain",
                        "shoulder_biceps_lift_pain", "shoulder_q28",
                        "shoulder_bicipital_clin_speed",
                        "shoulder_bicipital_clin_yergason"])

    # --- Calcific: inverted movement red fixed, document reds added.
    set_red(get_q(data, "shoulder_q34"), "No")
    if "shoulder_calcific_pain_type" not in qmap(calcific):
        calcific["questions"].append(make_q(
            "shoulder_calcific_pain_type", "Is the shoulder pain dull and aching, or sharp?",
            [("Dull, aching", True), "Sharp"]))
    if "shoulder_calcific_onset" not in qmap(calcific):
        calcific["questions"].append(make_q(
            "shoulder_calcific_onset", "Did this shoulder pain begin suddenly or gradually?",
            ["Sudden", ("Gradual", True)], category="onset"))
    if "shoulder_calcific_resolves" not in qmap(calcific):
        calcific["questions"].append(yes_no(
            "shoulder_calcific_resolves",
            "Does the pain settle within a few days and movement return?",
            None))
    resolves = get_q(data, "shoulder_calcific_resolves")
    clear_red(resolves)
    add_increase(resolves, "Yes", ["CALCIFIC TENDINITIS"])
    if "shoulder_calcific_clin_xray" not in qmap(calcific):
        calcific["questions"].append(clinician_q(
            "shoulder_calcific_clin_xray",
            "Clinician: X-ray shows calcification in the rotator cuff tendon?",
            "CALCIFIC TENDINITIS", category="special-test"))
    calcific["entry_criteria"] = age_entry("Age 30 years and older",
                                           "Age below 36 years")
    reorder(calcific, ["shoulder_calcific_pain_type",
                       "shoulder_calcific_onset", "shoulder_q33",
                       "shoulder_q33_night_pain", "shoulder_calcific_resolves",
                       "shoulder_calcific_clin_xray", "shoulder_q34"])
    # Document calcific onset / cannot-move duplicate the initial screen
    # answers: carry them over instead of re-asking (sudden onset or
    # can-move exits calcific; gradual + cannot-move count as its reds).
    for qid, twin, mapping in (
        ("shoulder_calcific_onset", "shoulder_q3",
         {"Gradual": "Gradual", "Sudden": "Sudden"}),
        ("shoulder_q34", "shoulder_initial_cannot_lift",
         {"Yes": "No"}),
    ):
        q = get_q(data, qid)
        q["duplicateOf"] = twin
        q["duplicateAnswerMap"] = mapping
    # Biceps lesions are document "(Confirmation)" sections: blue tests
    # confirm them, patient answers only raise a clinician suspicion.
    for c in (bicipital, rupture, hourglass):
        c["clinician_confirmation_only"] = True

    # --- Cuff: age band entry, lift clinician, sole patient red.
    delete_question(data, "shoulder_q29")
    delete_question(data, "shoulder_q30_weakness")
    lift = get_q(data, "shoulder_q30_lift")
    lift["clinicianOnly"] = True
    lift["patientVisible"] = False
    lift["category"] = "observation"
    lift["question"] = ("Clinician: Can the patient lift the arm out to "
                        "the side and hold it up?")
    clear_red(lift)
    cuff["entry_criteria"] = age_entry("Age 46 years and older")
    reorder(cuff, ["shoulder_q30_lift", "shoulder_q30"])

    # --- Biceps rupture / hourglass: blue items clinician plain.
    for qid in ("shoulder_biceps_lump", "shoulder_biceps_bruise"):
        q = get_q(data, qid)
        q["clinicianOnly"] = True
        q["patientVisible"] = False
        q["category"] = "observation"
        clear_red(q)
    rupture["entry_criteria"] = age_entry("Age 51 years and older")
    for qid in ("shoulder_hourglass_buckle", "shoulder_hourglass_range"):
        q = get_q(data, qid)
        q["clinicianOnly"] = True
        q["patientVisible"] = False
        q["category"] = "observation"
        clear_red(q)
    hourglass["recommended_tests"] = [
        "Check for catching or buckling on elevation",
        "Check end-range elevation"]
    if "tests" in hourglass:
        hourglass["tests"] = list(hourglass["recommended_tests"])
    reorder(hourglass, ["shoulder_hourglass_buckle",
                        "shoulder_hourglass_range", "shoulder_hourglass_pain"])

    # --- SLAP: loading red + clinician tests.
    if "shoulder_slap_loading" not in qmap(slap):
        slap["questions"].insert(0, yes_no(
            "shoulder_slap_loading",
            "Does loading the arm with weight make the pain worse?", "Yes"))
    for qid, text in [
        ("shoulder_slap_clin_throw", "Clinician: Pain or clicking on throwing movement?"),
        ("shoulder_slap_clin_obrien", "Clinician: O'Brien test positive?"),
    ]:
        if qid not in qmap(slap):
            slap["questions"].append(clinician_q(
                qid, text, "SLAP Lesion", category="special-test"))
    reorder(slap, ["shoulder_slap_loading", "shoulder_slap_fall",
                   "shoulder_slap_click", "shoulder_slap_clin_throw",
                   "shoulder_slap_clin_obrien", "shoulder_slap_weakness"])

    # --- Adhesive: phase single-select, night final red.
    outward = get_q(data, "shoulder_adhesive_outward")
    outward["question"] = "Which movements are difficult?"
    outward["answers"] = []
    for value in ("Turning the arm outward or taking it away from the body",
                  "Turning the arm inward or moving it across the body",
                  "Both outward and inward movements", "Neither"):
        a = ans(outward, value)
        a["effects"]["optionColor"] = None if value == "Neither" else "red"
    delete_question(data, "shoulder_adhesive_inward")
    if "shoulder_adhesive_extension" not in qmap(adhesive):
        adhesive["questions"].append(yes_no(
            "shoulder_adhesive_extension",
            "Is moving the arm backwards easier than other movements?", "Yes"))
    night = get_q(data, "shoulder_adhesive_night")
    set_red(night, "Yes")
    remove_increase(night, "Yes")
    history = get_q(data, "shoulder_adhesive_history")
    clear_red(history)
    add_increase(history, "Yes", ["Adhesive Capsulitis"])
    if "shoulder_adhesive_neurosurgery" not in qmap(adhesive):
        adhesive["questions"].append(yes_no(
            "shoulder_adhesive_neurosurgery",
            "Have you had brain or spine surgery?", None, category="history"))
    neuro = get_q(data, "shoulder_adhesive_neurosurgery")
    clear_red(neuro)
    add_increase(neuro, "Yes", ["Adhesive Capsulitis"])
    if "shoulder_adhesive_trauma" not in qmap(adhesive):
        adhesive["questions"].append(make_q(
            "shoulder_adhesive_trauma", "Did this follow an injury?",
            ["Yes, after an injury", "No, it came on without injury"],
            category="history"))
    trauma_q = get_q(data, "shoulder_adhesive_trauma")
    clear_red(trauma_q)
    add_increase(trauma_q, "Yes, after an injury", ["Adhesive Capsulitis"])
    add_increase(trauma_q, "No, it came on without injury",
                 ["Adhesive Capsulitis"])
    if "shoulder_adhesive_clin_rom" not in qmap(adhesive):
        adhesive["questions"].append(clinician_q(
            "shoulder_adhesive_clin_rom",
            "Clinician: Are both active and passive shoulder movements limited?",
            "Adhesive Capsulitis"))
    adhesive["entry_criteria"] = age_entry("Age 40 years and older",
                                           "Age below 61 years")
    reorder(adhesive, ["shoulder_adhesive_stiffness",
                       "shoulder_adhesive_outward",
                       "shoulder_adhesive_extension",
                       "shoulder_adhesive_history",
                       "shoulder_adhesive_neurosurgery",
                       "shoulder_adhesive_trauma",
                       "shoulder_adhesive_clin_rom",
                       "shoulder_adhesive_night"])

    # --- Subluxation.
    get_q(data, "shoulder_q36")["category"] = "history"
    for qid, text in [
        ("shoulder_sublux_clin_apprehension", "Clinician: Apprehension test positive?"),
        ("shoulder_sublux_clin_fulcrum", "Clinician: Fulcrum test positive?"),
        ("shoulder_sublux_clin_drawer", "Clinician: Drawer test positive?"),
    ]:
        if qid not in qmap(sublux):
            sublux["questions"].append(clinician_q(
                qid, text, "RECURRENT SHOULDER SUBLUXATION",
                category="special-test"))
    sublux["recommended_tests"] = ["Apprehension Test", "Fulcrum Test",
                                   "Drawer Test"]
    if "tests" in sublux:
        sublux["tests"] = list(sublux["recommended_tests"])
    sublux["entry_criteria"] = age_entry("Age 18 years and older",
                                         "Age below 26 years")
    reorder(sublux, ["shoulder_q36", "shoulder_q37",
                     "shoulder_sublux_clin_apprehension",
                     "shoulder_sublux_clin_fulcrum",
                     "shoulder_sublux_clin_drawer", "shoulder_q38"])

    # --- RA / OA.
    smoking = get_q(data, "shoulder_q41")
    clear_red(smoking)
    add_increase(smoking, "Yes", ["RHEUMATOID ARTHRITIS"])
    if "shoulder_ra_clin_imaging" not in qmap(ra):
        ra["questions"].append(clinician_q(
            "shoulder_ra_clin_imaging",
            "Clinician: Imaging shows erosions or joint damage?",
            "RHEUMATOID ARTHRITIS", category="special-test"))
    reorder(ra, ["shoulder_q39", "shoulder_q40", "shoulder_q41",
                 "shoulder_q43", "shoulder_q44", "shoulder_ra_clin_imaging",
                 "shoulder_q45"])
    get_q(data, "shoulder_q46")["category"] = "history"
    oa_night = get_q(data, "shoulder_q47")
    clear_red(oa_night)
    add_depends(oa_night,
                {"questionId": "shoulder_adhesive_night",
                 "values": ["Yes", "No"], "exclude": True})
    if "shoulder_oa_clin_imaging" not in qmap(oa):
        oa["questions"].append(clinician_q(
            "shoulder_oa_clin_imaging",
            "Clinician: Imaging shows joint space narrowing or bone spurs?",
            "OSTEOARTHRITIS", category="special-test"))
    oa["entry_criteria"] = age_entry("Age 50 years and older",
                                     "Age below 61 years")
    reorder(oa, ["shoulder_q46", "shoulder_q47", "shoulder_q48",
                 "shoulder_q49", "shoulder_oa_clin_imaging", "shoulder_q50"])

    # Clinician checks only listed when their patient trigger was present.
    clin_gates = [
        ("shoulder_q9", {"questionId": "shoulder_q8", "values": ["Yes"]}),
        ("shoulder_q25", {"questionId": "shoulder_q24", "values": ["Yes"]}),
        ("shoulder_q28", {"questionId": "shoulder_biceps_front_pain", "values": ["Yes"]}),
        ("shoulder_bicipital_clin_speed", {"questionId": "shoulder_biceps_front_pain", "values": ["Yes"]}),
        ("shoulder_bicipital_clin_yergason", {"questionId": "shoulder_biceps_front_pain", "values": ["Yes"]}),
        ("shoulder_calcific_clin_xray", {"questionId": "shoulder_calcific_pain_type", "values": ["Dull, aching"]}),
        ("shoulder_q30_lift", {"anyOf": [
            {"questionId": "shoulder_initial_cannot_lift", "values": ["Yes"]},
            {"questionId": "shoulder_q2", "values": ["Yes"]}]}),
        ("shoulder_hourglass_buckle", {"questionId": "shoulder_q8", "values": ["Yes"]}),
        ("shoulder_hourglass_range", {"questionId": "shoulder_q8", "values": ["Yes"]}),
        ("shoulder_slap_clin_throw", {"questionId": "shoulder_slap_loading", "values": ["Yes"]}),
        ("shoulder_slap_clin_obrien", {"questionId": "shoulder_slap_loading", "values": ["Yes"]}),
        ("shoulder_adhesive_clin_rom", {"questionId": "shoulder_adhesive_stiffness", "values": ["Yes"]}),
        ("shoulder_sublux_clin_apprehension", {"questionId": "shoulder_q36", "values": ["Yes"]}),
        ("shoulder_sublux_clin_fulcrum", {"questionId": "shoulder_q36", "values": ["Yes"]}),
        ("shoulder_sublux_clin_drawer", {"questionId": "shoulder_q36", "values": ["Yes"]}),
        ("shoulder_ra_clin_imaging", {"questionId": "shoulder_q39", "values": ["Yes"]}),
        ("shoulder_oa_clin_imaging", {"questionId": "shoulder_q46", "values": ["Yes"]}),
    ]
    for qid, gate in clin_gates:
        q = get_q(data, qid)
        q.pop("dependsOn", None)
        add_depends(q, gate)

    reorder_conditions(data, [
        "Initial Assessment", "Clavicle Fracture",
        "Shoulder Impingement Syndrome", "Subacromial Bursitis",
        "Subacute tendinitis OR Painfularc syndrome", "Chronic Tendinitis",
        "Cuff Disruption", "CALCIFIC TENDINITIS", "Bicipital Tendinitis",
        "Biceps Tendon Rupture", "Hourglass Biceps", "SLAP Lesion",
        "Adhesive Capsulitis", "RECURRENT SHOULDER SUBLUXATION",
        "RHEUMATOID ARTHRITIS", "OSTEOARTHRITIS",
        "General Examination (clinician)"])
    normalize_clinician_questions(data)
    finalize_condition_order(data)
    save("Shoulder Region.json", data, "2026-12-23T11:00:00.000Z")


# __REGION_FUNCTIONS__


if __name__ == "__main__":
    import sys
    regions = sys.argv[1:] or ["cervical", "lumbar", "knee", "ankle",
                               "wrist", "hip", "shoulder"]
    for name in regions:
        globals()[name]()
    print("region fixes applied:", ", ".join(regions))

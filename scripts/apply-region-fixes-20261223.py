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
        "inputType": "select",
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


if __name__ == "__main__":
    cervical()
    print("region fixes applied: cervical")

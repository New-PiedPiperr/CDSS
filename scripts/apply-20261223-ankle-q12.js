// Ankle Q12 (No walk) was the plain Deltoid history question
// (ankle_q34, previous fibular fracture). Answering No there did not
// skip to the next condition, it asked the defining inner-pain question
// next, so the No branch did not advance as branching requires.
// Fix: ask each condition's defining (red) question first and move the
// plain history/risk-factor question after it, before the final red
// question so it is still collected on the Yes path. Same pattern for
// Malleolar (sports) and Calcaneal (osteoporosis) first questions.
// Idempotent: re-running produces the same order.
const fs = require('fs');
const path = 'public/rules/Ankle Region.json';
const data = JSON.parse(fs.readFileSync(path, 'utf8'));

const ORDER = {
  'Deltoid Ligament Tear': ['ankle_q34_inner_pain', 'ankle_q34', 'ankle_q34_mechanism'],
  'MALLEOLAR FRACTURES OF THE ANKLE': [
    'ankle_q39',
    'ankle_q40',
    'ankle_q38',
    'ankle_q41',
    'ankle_q42',
    'ankle_q43',
  ],
  'CALCANEAL FRACTURES': [
    'ankle_q45',
    'ankle_q46',
    'ankle_q47',
    'ankle_q47_heel_broad',
    'ankle_q48',
    'ankle_q44',
    'ankle_q49',
    'ankle_q50',
  ],
};

for (const condition of data.conditions) {
  const order = ORDER[condition.name];
  if (!order) continue;
  const byId = new Map(condition.questions.map((q) => [q.id, q]));
  const missing = order.filter((id) => !byId.has(id));
  if (missing.length) throw new Error(`${condition.name} missing ${missing}`);
  const rest = condition.questions.filter((q) => !order.includes(q.id));
  condition.questions = [...order.map((id) => byId.get(id)), ...rest];
}

fs.writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
console.log('ankle defining-question-first order applied');

'use client';

import React, { useMemo, useState } from 'react';
import { Activity, ShieldCheck, Search, BookOpen, ArrowRight } from 'lucide-react';
import { Card, CardContent, Badge, Input } from '@/components/ui';

const REGIONS = [
  {
    name: 'Lumbar Region',
    tests: [
      { name: 'Lasegue’s Test (SLR)', purpose: 'For Sciatica/Disc Herniation.' },
      { name: 'Bragard Test', purpose: 'Modification of SLR with dorsiflexion.' },
      { name: 'Bowstring Test', purpose: 'Popliteal compression for sciatic nerve.' },
      {
        name: 'Femoral Nerve Stretch Test',
        purpose: 'For anterior thigh pain (Wasserman sign).',
      },
      { name: 'Kernig Test', purpose: 'For meningeal/nerve root irritation.' },
      { name: 'Milgram Test', purpose: 'Intrathecal pressure test.' },
      {
        name: 'Bicycle Stress Test',
        purpose: 'Differentiates neurogenic vs. vascular claudication.',
      },
      { name: 'Two-stage Treadmill Test', purpose: 'For Spinal Stenosis.' },
      { name: 'Lumbar Extension-Loading Test', purpose: 'For Spinal Stenosis.' },
      { name: 'Modified Schober’s Test', purpose: 'For Ankylosing Spondylitis (ROM).' },
      {
        name: 'Lateral Lumbar Flexion',
        purpose: 'For Ankylosing Spondylitis (Fingertip to Floor).',
      },
    ],
  },
  {
    name: 'Ankle Region',
    tests: [
      { name: 'Thompson’s (Simmond’s) Test', purpose: 'For Achilles Tendon Rupture.' },
      { name: 'Talar Tilt Test', purpose: 'For Calcaneofibular/ATFL ligament injury.' },
      { name: 'Anterior Drawer Test', purpose: 'For ATFL tear.' },
      { name: 'Squeeze Test', purpose: 'For Syndesmosis injury (High ankle sprain).' },
      { name: 'Tinel’s Sign', purpose: 'For Tarsal Tunnel Syndrome.' },
      { name: 'Dorsiflexion-Eversion Test', purpose: 'For Tarsal Tunnel Syndrome.' },
    ],
  },
  {
    name: 'Cervical Region',
    tests: [
      {
        name: 'Spurling’s Test',
        purpose: 'For Cervical Radiculitis/Nerve root compression.',
      },
      { name: 'Cervical Distraction Test', purpose: 'Relief test for radiculopathy.' },
    ],
  },
  {
    name: 'Shoulder Region',
    tests: [
      { name: 'Painful Arc Test', purpose: 'For Impingement Syndrome (SIS).' },
      { name: 'Neer Impingement Sign', purpose: 'For Subacromial Impingement.' },
      { name: 'Hawkins-Kennedy Test', purpose: 'For Anterolateral impingement.' },
      { name: 'Jobe’s Test', purpose: 'For Supraspinatus irritation.' },
      { name: 'Empty Can Test', purpose: 'For Supraspinatus tear/weakness.' },
      { name: 'Infraspinatus Test', purpose: 'For Infraspinatus tear.' },
      { name: 'Belly Press Test', purpose: 'For Subscapularis tear.' },
      { name: 'Lift-Off Test', purpose: 'For Subscapularis weakness.' },
      { name: 'Lag Sign / Drop Sign', purpose: 'For Rotator Cuff tears.' },
      { name: 'Speed’s Test', purpose: 'For Bicipital Tendinitis.' },
      { name: 'Yergason’s Test', purpose: 'For Bicipital Tendinitis.' },
      { name: 'O’Brien’s Test', purpose: 'For SLAP Lesions.' },
      { name: 'Apprehension Test', purpose: 'For Shoulder Instability/Subluxation.' },
      { name: 'Fulcrum’s Test', purpose: 'For Shoulder Instability.' },
      { name: 'Drawer’s Test', purpose: 'For Shoulder Instability.' },
    ],
  },
  {
    name: 'Elbow Region',
    tests: [
      { name: 'Maudsley’s Test', purpose: 'For Lateral Epicondylitis (Tennis Elbow).' },
      { name: 'Cozen’s Test', purpose: 'For Lateral Epicondylitis.' },
      { name: 'Mill’s Sign', purpose: 'For Lateral Epicondylitis.' },
      { name: 'Valgus Stress Test', purpose: 'For Medial Ligament Injury.' },
      { name: 'O’Driscoll’s Hook Test', purpose: 'For Distal Biceps Tendon Avulsion.' },
    ],
  },
  {
    name: 'Knee Region',
    tests: [
      { name: 'McMurray’s Test', purpose: 'For Meniscus Tear screening.' },
      {
        name: 'Thessaly Test',
        purpose: 'For Meniscal pathology under weight-bearing rotation.',
      },
      {
        name: 'Clarke’s Sign / Patellar Grind',
        purpose: 'For Patellofemoral Pain Syndrome (PFPS).',
      },
      {
        name: 'Patellar Apprehension Test',
        purpose: 'For Patellar Dislocation / Subluxation.',
      },
      { name: 'Noble Compression Test', purpose: 'For Iliotibial Band Syndrome (ITBS).' },
    ],
  },
  {
    name: 'Hip Region',
    tests: [
      {
        name: 'FABER (Patrick’s) Test',
        purpose: 'For Hip Osteoarthritis and intra-articular pain.',
      },
      {
        name: 'FADIR Impingement Test',
        purpose: 'For Femoroacetabular Impingement / Labral Tear.',
      },
      { name: 'Trendelenburg Sign', purpose: 'For Gluteus medius weakness / GTPS.' },
    ],
  },
  {
    name: 'Wrist Region',
    tests: [
      { name: 'Phalen’s Test', purpose: 'For Carpal Tunnel Syndrome (CTS).' },
      { name: 'Finkelstein’s Test', purpose: 'For De Quervain’s Tenosynovitis.' },
      {
        name: 'Anatomical Snuffbox Tenderness',
        purpose: 'For Scaphoid Fracture red-flag screening.',
      },
    ],
  },
];

export default function ClinicalRulebookPage() {
  const [query, setQuery] = useState('');

  const filteredRegions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return REGIONS;
    return REGIONS.map((r) => ({
      ...r,
      tests: r.tests.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.purpose.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q)
      ),
    })).filter((r) => r.tests.length > 0);
  }, [query]);

  return (
    <div className="mx-auto max-w-7xl space-y-10 pb-20">
      <header className="bg-card border-border flex flex-col gap-6 rounded-[3rem] border p-10 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-6">
          <div className="bg-primary/10 text-primary shrink-0 rounded-2xl p-4">
            <BookOpen className="h-8 w-8" />
          </div>
          <div>
            <h1 className="mb-1 text-3xl font-bold tracking-tight uppercase">
              Clinical Heuristic Rulebook
            </h1>
            <p className="text-muted-foreground max-w-xl font-medium">
              Reference directory of confirmatory physical tests mapped across all 8
              musculoskeletal screening regions.
            </p>
          </div>
        </div>
        <div className="relative w-full lg:w-72">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter tests or region..."
            className="h-12 rounded-2xl pl-10"
          />
        </div>
      </header>

      <div className="grid grid-cols-1 gap-12">
        {filteredRegions.map((region) => (
          <section key={region.name} className="space-y-6">
            <div className="flex items-center gap-4 px-4">
              <h2 className="text-foreground shrink-0 text-xl font-bold tracking-widest uppercase">
                {region.name}
              </h2>
              <div className="bg-border h-px flex-1" />
              <Badge
                variant="outline"
                className="bg-muted/30 rounded-full px-4 py-1 text-[10px] font-bold tracking-widest uppercase"
              >
                {region.tests.length} Tests
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {region.tests.map((test) => (
                <Card
                  key={`${region.name}-${test.name}`}
                  className="group bg-card overflow-hidden rounded-[2rem] border-none shadow-sm transition-all hover:shadow-md"
                >
                  <CardContent className="p-8">
                    <div className="mb-4 flex items-center justify-between">
                      <div className="bg-muted/50 text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary flex h-10 w-10 items-center justify-center rounded-xl transition-colors">
                        <Activity className="h-5 w-5" />
                      </div>
                      <ArrowRight className="text-muted-foreground h-4 w-4 opacity-0 transition-all group-hover:translate-x-1 group-hover:opacity-100" />
                    </div>
                    <h3 className="text-foreground mb-2 text-base leading-tight font-bold">
                      {test.name}
                    </h3>
                    <p className="text-muted-foreground text-xs leading-relaxed font-medium opacity-80">
                      {test.purpose}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="bg-primary/5 border-primary/20 flex flex-col items-center gap-8 rounded-[2.5rem] border p-10 text-center md:flex-row md:text-left">
        <div className="bg-primary flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-white">
          <ShieldCheck className="h-8 w-8" />
        </div>
        <div className="flex-1">
          <h4 className="mb-1 text-lg font-bold tracking-tight uppercase">
            Decision Support Reference Notice
          </h4>
          <p className="text-muted-foreground text-sm font-medium">
            Physical test recommendations support structured clinical examination during
            pilot evaluation and must be interpreted alongside independent clinician
            judgment.
          </p>
        </div>
      </div>
    </div>
  );
}

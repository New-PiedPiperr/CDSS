# CDSS Platform — Clinical Decision Support System

A modular musculoskeletal Clinical Decision Support System (CDSS) built with Next.js App Router, MongoDB/Mongoose, NextAuth v5, and deterministic branching clinical rules across 8 body regions for academic and clinical pilot use.

## Architecture & Project Structure

This project uses Next.js 16 (App Router) with strict role-based isolation across three authenticated portals (`PATIENT`, `CLINICIAN`, `ADMIN`), enforced both at the edge proxy (`src/proxy.js`) and inside portal layouts/API handlers.

```
src/
├── app/
│   ├── (public)/            # Landing, login, register, OTP verify, forgot-password, guide, privacy, terms
│   ├── (dashboard)/
│   │   ├── (patient)/       # Patient portal (/patient/*) — biodata, branching assessment, progress, documents, messages, notifications, settings
│   │   └── (clinician)/     # Clinician portal (/clinician/*) — triage/assigned queue, case details, guided physical testing, treatment, appointments, referrals, messages
│   ├── (admin)/             # Admin portal (/admin/*) — user management, clinician verification, case assignment, diagnostic modules, notifications, system settings, audit logs
│   ├── admin/page.js        # Admin sign-in entrypoint
│   ├── maintenance/page.js  # Maintenance mode notice page
│   └── api/                 # Backend API routes (NextAuth, OTP, assessment, diagnosis, guided-test, documents, upload, patient export/settings, admin)
│
├── actions/                 # Admin server actions (session- & role-guarded)
├── controllers/             # Patient settings & password controllers
├── lib/
│   ├── actions/messages.js  # Assignment-scoped clinician/patient/admin messaging actions
│   ├── ai-agent.js          # Provisional synthesis via Mistral (fails soft to rule-engine-only if unconfigured)
│   ├── authz.js             # ObjectId validation, PHI ownership, assignment, and URL checks
│   ├── branching-assessment-engine.js # Deterministic V2 clinical rule evaluation & red-flag tracking
│   ├── guided-test-engine.js # Confirmatory physical test flow engine
│   ├── role-routes.js       # Edge-safe role-to-dashboard route helpers
│   ├── db/connect.js        # Mongoose connection singleton
│   └── ml-bridge/           # Reserved placeholder (not executed in v1)
│
├── models/                  # Mongoose models (User, PatientProfile, DiagnosisSession, CaseFile, Appointment, TreatmentPlan, Message, Notification, EmailOtp, RateLimit, AdminSettings, AuditLog, DiagnosticModule, UserSession)
├── proxy.js                 # Next.js 16 route & role protection middleware/proxy
├── auth.js / auth.config.js # NextAuth v5 (Credentials + Google OAuth)
└── components/              # Portal UI, dashboard components, and shared UI primitives

public/rules/                # Authoritative runtime regional JSON rules (8 regions + test mappings + index; replaces legacy V1 medicalRules.js and draft docs/branching_*.json)
scripts/                     # Rule ingestion, migration, and verification scripts
test/                        # Automated rule integrity and branching engine test suite
```

## Roles & Core Pilot Workflow

1. **Patient (`PATIENT`)**
   - Registers with deferred email OTP verification (`/register` → `/verify`) or Google OAuth (strictly provisioned as `PATIENT` when signup is enabled).
   - Confirms biodata → selects affected body region (8 supported regions: Ankle, Cervical, Elbow, Hip, Knee, Lumbar, Shoulder, Wrist) → completes branching symptom questions → submits locked assessment (`pending_review`).
   - Can export personal records as JSON (`/api/patient/export` from Privacy Settings), upload supporting files, view recovery progress, and message their assigned clinician.
2. **Clinician (`CLINICIAN`)**
   - Manages assigned cases and triage queue, reviews full assessment trace and red flags, performs interactive guided physical tests (`/clinician/cases/[id]/guided-test`), saves clinical notes/diagnosis, creates treatment plans, schedules appointments, and authorizes referrals.
3. **Administrator (`ADMIN`)**
   - Approves and verifies clinician credentials, upgrades/manages user roles, assigns submitted cases to verified clinicians, configures system/security settings (including `maintenanceMode` and signup toggles), manages broadcast notifications, and inspects audit logs.

## Getting Started

### Prerequisites

- Node.js 20+
- `pnpm` (or `npm`)
- MongoDB (local or Atlas)
- Cloudinary account (for image/PDF document & avatar uploads)
- SMTP Gmail app password credentials (for OTP verification and assignment notifications)

### Installation & Setup

1. **Install dependencies**
   ```bash
   pnpm install
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env.local
   ```
   Fill in the variables documented in `.env.example`:
   - `MONGODB_URI` — MongoDB connection string
   - `AUTH_SECRET` — NextAuth v5 secret (`openssl rand -base64 32`)
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_FOLDER` — Cloudinary upload storage
   - `EMAIL`, `EMAIL_APP_PWD`, `OTP_EXPIRATION_TIME` — SMTP OTP & notification delivery
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — optional Google OAuth login (links only verified `PATIENT` accounts matching verified email)
   - `CDSS_AI_API_KEY`, `CDSS_AI_AGENT_ID` — optional Mistral API credentials (when omitted, assessment submission fails soft to the deterministic rule-engine-only provisional summary)
   - `NODE_ENV` — `development` or `production`

3. **Run development server**
   ```bash
   pnpm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Available Scripts

```bash
pnpm run dev           # Start Next.js development server
pnpm run build         # Build production bundle
pnpm run start         # Start production server
pnpm test              # Run rule & branching engine test suite (node test/run-all.js)
pnpm run format        # Format src/ with Prettier
pnpm run format:check  # Check formatting compliance
pnpm run ingest-rules  # Rule document ingestion utility (see scripts/ingest-rules.js)
```

## Security & Privacy Model (Pilot Reality)

- **Authentication & Sessions**: NextAuth v5 JWT sessions stored in HTTP-only cookies (`cdss.session-token`), enforced in `src/proxy.js` and server layouts/API routes.
- **Role Isolation**: `PATIENT`, `CLINICIAN`, and `ADMIN` routes and API handlers enforce strict role checks and record ownership/assignment boundaries.
- **Abuse Controls**: OTP send and forgot-password endpoints use MongoDB TTL-backed rate limiting (`RateLimit` collection) rather than process memory.
- **Transport & Storage**: Traffic relies on HTTPS/TLS in production deployment and platform encryption on MongoDB/Cloudinary. This pilot codebase does not assert formal HIPAA certification or custom application-layer KMS/AES-256 field encryption.

## Known Pilot Limitations & Out of Scope for v1

- **No ML / Bayesian Network Execution**: `src/lib/ml-bridge/` is a reserved placeholder; v1 diagnostic logic runs deterministically via `src/lib/branching-assessment-engine.js` with optional LLM narrative synthesis (`src/lib/ai-agent.js`).
- **No Built-in Video Consultations**: Scheduled appointments track time, location, and status and link to asynchronous messaging rather than real-time video rooms.
- **Locked Post-Submission Records**: Patient assessment answers and completed clinician guided-test runs are locked for audit traceability; an admin guided-test unlock/reset UI is deferred past v1.
- **Clinician Reports / Directory Sub-Pages**: Administrative reporting, user management, and clinician credentialing live strictly under `/admin/*`; stub clinician-side admin/report pages are excluded from v1.

## License

MIT License — see `LICENSE` if present in the repository root.

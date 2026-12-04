# PROJECT_CONTEXT

Living state of the Alma Platform project. Read this first at the start of a
session; the detailed reasoning lives in [`docs/`](docs/).

**Last updated:** 2026-12-04

---

## Product

**Alma Platform** — SaaS for dance academies.
**First customer:** Alma de Tango (Bogotá).
**Stage:** MVP launch in progress (5-day plan, `docs/09`). Backend and frontend built and tested locally; nothing deployed to Apps Script yet.

The platform is the product; Alma de Tango is the first tenant, not the target.
Every decision must survive a second academy.

---

## Architecture decisions

### Settled

| # | Decision | Rationale |
|---|---|---|
| 1 | **Google Sheets as the database** | The front desk already lives there and can fix anomalies by hand. Zero cost. Looker Studio connects natively. Migrate to Supabase at ~300 active students or ~150 daily check-ins. See [`docs/01`](docs/01-arquitectura.md). |
| 2 | **Google Apps Script as the API** | Single POST endpoint, action-routed. Avoids the CORS preflight Apps Script mishandles. |
| 3 | **Lovable + React + TypeScript frontend** | Not started. Prompts ready in [`docs/04`](docs/04-prompts-lovable.md). |
| 4 | **Phone + PIN authentication** | The audience spans ages 20–70. Passwords are where adoption dies. HMAC-signed stateless tokens; PINs stored only as `SHA-256(pin + salt)`. |
| 5 | **Rotating 90-second QR for check-in** | A static QR gets photographed and shared. Homegrown TOTP + class time window + one-attendance-per-class constraint. |
| 6 | **Never block a student at the door** | No balance → record as `SIN_PAQUETE`, flag it red on the front-desk board, return `ok: true`. The counter resolves it. |
| 7 | **Nothing is deleted** | Voiding writes `estado = ANULADO` and a reversing entry. Accounting auditability requires it. |
| 8 | **Deferred revenue tracked separately from cash** | Prepaid classes are a liability until delivered. See [`docs/06`](docs/06-comercial-y-contable.md). |
| 9 | **Code and API contract in English; data and user-facing text in Spanish** | See the language table in [`backend/apps-script/README.md`](backend/apps-script/README.md). |
| 10 | **`Mappers.gs` is the only Spanish↔English boundary** | Sheet rows never reach the client raw. A row on the wire without a mapper is a contract leak. |
| 11 | **Action names are `domain.verb` lowerCamelCase** | 31 routes, frozen and test-enforced. |
| 33 | **The pilot registration spreadsheet (`Personas`/`Estudiantes`/`ContactosEmergencia`/`Consentimientos`/`Log`) is separate from, and opened differently than, the CRM spreadsheet described in `docs/02`** | `spreadsheet_()` now resolves via `SpreadsheetApp.openById(scriptProp_('SPREADSHEET_ID'))`, not `getActiveSpreadsheet()` — a single-tenant, pre-Registry (#12) shortcut. Column headers are English, not Spanish (#9/#10's rule is scoped to the original CRM sheets; this pilot sheet was bootstrapped to match the frontend's TypeScript types directly, so `Mappers.gs` still translates, but row→DTO is closer to the identity mapping). IDs are non-sequential (`PER_<uuid>`, `STU_<uuid>`, …) via `newId_()`, not `nextId_()`, for safe later migration. |

### Approved, not yet implemented

| # | Decision | Notes |
|---|---|---|
| 12 | **Multi-tenancy: one spreadsheet per tenant + a central Registry** | Physical isolation; a cross-tenant leak cannot happen by forgetting a filter. Backend becomes standalone and resolves the tenant's spreadsheet via `openById`. Scope changes `spreadsheets.currentonly` → `spreadsheets`. **The scope change landed** (needed for #19's `openById`); the Registry itself has not. |
| 13 | **The client never sends `spreadsheetId`** | Before auth, `auth.login` may take `tenantSlug`. After auth, `tenantId` from the verified token is the source of truth. A conflicting `tenantSlug` returns `403 TENANT_MISMATCH`. A `tenantId` in the request body is never trusted. |
| 14 | **Secrets live in `PropertiesService`, never in a sheet** | `PLATFORM_TOKEN_SECRET`, `TENANT_<ID>_QR_SECRET`, `TENANT_<ID>_API_KEY`. `PlatformConfig` and tenant `Config` hold non-sensitive values only. Secrets never appear in API responses or logs. **Partially landed**: `doPost`'s API key check now reads `BACKEND_API_KEY` from `PropertiesService` (was `Config.API_KEY`, a sheet), but flat/single-tenant — not yet the `TENANT_<ID>_API_KEY` naming this decision specifies. Revisit at #12. |
| 15 | **IDs are unique per tenant, not globally** | `AL-0042` means nothing without a tenant. No query may join across two spreadsheets assuming uniqueness. |
| 16 | **Triggers isolate tenant failures** | One failing tenant must not stop the others. |
| 17 | **Registry lookups use `CacheService`, status always revalidated** | Suspended or inactive tenants are rejected before route execution. |
| 18 | **No provisioning UI yet** | Onboarding a tenant is a Registry row plus a template copy, done by hand. |
| 19 | **Attendance roster is a separate layer from package consumption** | `AsistenciaClase` (new sheet, `docs/02-modelo-datos-sheets.md` §11) tracks EXPECTED/CONFIRMED/PRESENT/ABSENT/LATE/EXCUSED/CANCELLED per (student, class). It never touches `Asistencias`/`Paquetes`/`Puntos` directly — it calls the existing `recordAttendance_` consumption path only when `ATTENDANCE_CONSUMPTION_MODE = ENFORCE`. Confirmation (`Confirmaciones`) is intent; attendance (`AsistenciaClase`) is result — never the same row. |
| 20 | **`ATTENDANCE_CONSUMPTION_MODE = OBSERVE \| ENFORCE` (Config key)** | Pilot ships in `OBSERVE`: attendance is operationally authoritative but no package/points are touched. `ENFORCE` reuses `recordAttendance_` on PRESENT/LATE at class close. Do not flip to `ENFORCE` until pilot-week attendance accuracy is validated. |
| 21 | **`EXPECTED` is not derived from `Confirmaciones`** | For the first pilot, reception seeds the expected roster directly as `AsistenciaClase` rows in `EXPECTED`. Confirming only moves an existing row to `CONFIRMED`; it does not create the roster. This keeps expected/confirmed/present as three independent funnel metrics. |
| 22 | **`ANYONE_ANONYMOUS` Web App access is a connectivity constraint, not the target security model** | Apps Script's CORS preflight handling forces this for the Netlify Function → Apps Script call. Real authorization is `BACKEND_API_KEY` (server-side Netlify env only, never sent to the browser) + session token + role checks in `Code.gs`. **Revisit before any production rollout broader than the controlled pilot** — candidate: `access: DOMAIN` or moving the backend behind a signed-request scheme. Track as a future ADR. |
| 23 | **Reception is renamed Gestión in the UX** | Gestión can perform every Student operation on behalf of a selected student (confirm/cancel a class, report a payment), plus operational management (approve/reject payments, assign the sale consecutive, manual class restoration). Every on-behalf action records `actedBy`, `actedFor`, `timestamp`, and `reason` when applicable — never silently attributed to the student. |
| 24 | **One application, role-separated routes: `/student`, `/gestion`, `/admin`, future `/teacher`** | **Hidden navigation is not authorization.** The demo's role switcher is a presenter convenience (documented as such in `RoleSwitcher.tsx`); before any real rollout, every route and API action needs a real server-side role check — not just a hidden nav link. |
| 25 | **Four rooms, temporary demo labels** | Two large (`Salón Grande 1/2`, comfortable capacity >20, no invented exact maximum) and two small (`Salón Pequeño 1/2`, comfortable capacity 12). Alma has not assigned official room names yet — these are explicitly temporary. |
| 26 | **QR check-in is removed from MVP scope** | Student selects and confirms a class (intent); Gestión can do it on the student's behalf. `CONFIRMED` (intent) and `ATTENDED` (physical validation, e.g. Gestión's manual check-in at the door) stay explicitly distinct states — confirming never implies attendance. Student self-service cancellation deadline: **T-30 minutes**. |
| 27 | **Payment report → review → activation, not instant self-checkout** | Payment methods: cash, Davivienda QR/transfer, card. Student or Gestión reports a payment (+ optional proof note) → `PENDING_REVIEW`. Jonathan or Iván approve or reject; approving assigns the physical sale/receipt consecutive. **Approval timestamp starts the plan; validity is exactly 30 days from approval** — not the selected package type's own validity table. |
| 28 | **Manual class restoration is exceptional, not a general credit tool** | Gestión-only, reason-gated to `MEDICAL` or `CALAMITY`, usable only within the current plan's validity window, and fully audited via the same `actedBy`/`actedFor`/`timestamp`/`reason` trail as on-behalf actions. |
| 29 | **Online enrollment covers adult and minor flows** | A minor requires guardian/responsible-person information: name, phone, relationship. |
| 30 | **EPS is collected for emergency purposes only, treated as sensitive personal data** | Never displayed outside an emergency-handling context; not a marketing or eligibility field. |
| 31 | **Consent is four separate, independently-gated choices** | Personal-data processing, sensitive-health-data processing, internal image/video use, public/social-media image/video use. None implies another. **Legal copy for all four is explicitly pending legal validation** — the pilot prototype ships placeholder text only, not reviewed language. |
| 32 | **Production architecture target: Netlify → Apps Script → Sheets (operational data) + Drive (documents)** | Reaffirms decisions #1–#2; Drive for documents (e.g. payment proofs, enrollment forms) is new. **Not implemented in the v0.2 pilot prototype** — see below, the prototype is frontend-only, shared in-memory mock state. |

### Known gap — `guardianRelationship` has no column

The registration form collects the guardian's relationship to a minor
(MADRE/PADRE/ACUDIENTE) — required for a legally meaningful consent record
— but neither `Personas` nor `Consentimientos` has a column for it, and the
pilot spreadsheet schema was not to be modified without stopping to ask
first. `registration.detail` always returns `guardianRelationship: null`
today. Recommended fix: add a `relationship` column to `Consentimientos`
(it already carries `guardianPersonId`, so this sits naturally next to it)
— a schema change, needs explicit sign-off before implementing.

---

## Completed milestones

### M0 — Planning ✅ `f265770`
Nine documents: scope, architecture, Sheets data model, API contract, Lovable
prompts, loyalty program, commercial/accounting model, 4-week roadmap, cost
analysis. Plus a working Apps Script backend (~1,800 lines).

### M1 — English internals ✅ `878031c`
All functions, variables, constants and comments translated. Four modules
renamed: `Alumnos.gs`→`Students.gs`, `Checkin.gs`→`CheckIn.gs`,
`Puntos.gs`→`Loyalty.gs`, `Recepcion.gs`→`FrontDesk.gs`.

### M2 — English API contract ✅ `3808435`
Request/response fields, error codes and the error envelope
(`{codigo,mensaje}` → `{code,message}`) translated. `Mappers.gs` added as the
storage↔contract boundary. `package.json` and the dependency-free contract test
suite added.

### M3 — English route names ✅ `dfcc1fc`
All 26 action names renamed to `domain.verb`. `routes.test.js` added, enforcing
the frozen route set and the absence of every legacy name in both code and docs.

---

## Repository status

**Working branch:** `claude/alma-tango-crm-mvp-nf1u12` (never merge to `main` without the product owner's approval)
**Remote:** `juliandavidoviedo/Alma_de_Tango` — **public repository** (see `docs/10` D-09: make private before real data)
**Frontend:** `juliandavidoviedo/juliandavidoviedo-alma-platform-demo`, branch `feature/demo-v0.1` (PR #1 open, not merged), Netlify deploy previews.

```
d76bf4f  docs(data-model): document the 9 MVP sheets (§12)
c3c25b3  test(backend): end-to-end MVP flows over an in-memory spreadsheet
d9bd292  feat(backend): add the 17 MVP routes (enrollment, account, sessions, attendance)
2ebe2f1  feat(backend): Users-based auth, sheet setup and pilot-schema audit log
18d9bb2  feat(backend): add pure MVP business rules with Node tests
67e269e  docs: add MVP launch implementation spec
dd3dcf3  docs: add decision log for CTO review
```

`f265770` and `878031c` are authored by the product owner by agreement and must not be rewritten.

```
backend/apps-script/   router (Code.gs, 48 routes), Lib.gs (only SpreadsheetApp user),
                       Mappers.gs (only DTO boundary), Rules.gs (pure MVP rules),
                       MvpCommon.gs, Enrollment.gs, Account.gs, Sessions.gs, Setup.gs,
                       Auth.gs (Users sheet), Registration.gs + legacy CRM modules
backend/tests/         contract, routes, rules, flows (doPost over fake Apps Script services)
docs/                  00–10 (09 = MVP spec, 10 = decision log for the CTO)
package.json           v0.2.0, private, zero dependencies
```

### Tests

```
npm test        →  406 checks passed
  test:contract →   92  DTO field names + mapping behavior
  test:routes   →  136  route registry (48 frozen), handlers, naming, legacy absence, docs sync
  test:rules    →   76  pure business rules (validity, make-up eligibility, decrement, overdue, receipts)
  test:flows    →  102  end-to-end MVP flows through doPost against an in-memory spreadsheet
```

No framework, no dependencies, no `npm install` required.

### Standing validation commands

```bash
npm test
# syntax
cd backend/apps-script && for f in *.gs; do cp "$f" /tmp/v.js && node --check /tmp/v.js || echo "FAIL $f"; done
# architecture: SpreadsheetApp must not escape core infrastructure
grep -rln SpreadsheetApp --include=*.gs backend/apps-script | grep -v Lib.gs
```

---

## MVP launch (current) — staff-led enrollment, dues, rosters, attendance

Spec: [`docs/09-plan-mvp-lanzamiento.md`](docs/09-plan-mvp-lanzamiento.md). Decisions: [`docs/10-decisiones-para-cto.md`](docs/10-decisiones-para-cto.md). Process maps and wireframes live in the design canvas shared with the director (not in the repo).

**Decided with the product owner (2026-11/12):**
- Gestión (operator) enrolls; the public form `/registro-estudiante` becomes a *pre-registration* (`PENDING_REVIEW`) that staff complete.
- Roster attendee types `INSCRITO | SUELTA | REPOSICION`. Drop-in is paid and never decrements; make-up needs a valid plan on that date and capacity, never decrements; only `INSCRITO` on a package plan decrements.
- Class not given → session `NOT_GIVEN`, nobody decremented, confirmed attendees copied to a replacement session as `REPOSICION`; student message is manual (WhatsApp) in the MVP.
- Dues: account items sorted by days overdue; staff mark paid. No online payments, no automatic notifications, no events module in the MVP.
- Roles: `STAFF`, `TEACHER`, `STUDENT`, login by phone + PIN from the new `Users` sheet.

**Built (not deployed):**
- Backend: 9 new sheets (`Users`, `Plans`, `Groups`, `Memberships`, `Sessions`, `RosterEntries`, `Attendance`, `Payments`, `AccountItems`), 17 new routes (`plans.*`, `groups.*`, `enrollment.*`, `account.*`, `sessions.*`, `attendance.mark`), `Setup.gs` editor entry points `setupMvpSheets()` and `createStaffUserFromProperty()`. Classes used are derived from `Attendance`, not a counter. Receipts are sequential under the lock (`RC-000001`).
- Frontend: `/ingresar` (phone + PIN), Gestión → *Academia* tab (Inscribir, Lista de clase, Mensualidades, Caja), `/teacher` attendance, `/student/cuenta`. Works fully in mock mode; pilot mode needs the backend deployed. Typecheck, lint and build pass in both modes.

**Human steps for Google (day 1), no secrets in the repo:**
1. Link a standard Google Cloud project to the Apps Script project; enable Apps Script API and Sheets API; configure the OAuth consent screen.
2. Script Properties: keep `SPREADSHEET_ID`, `BACKEND_API_KEY`; add `PLATFORM_TOKEN_SECRET` (long random value).
3. `clasp push`, then run `setupMvpSheets()` once from the editor (idempotent).
4. Per staff/teacher user: set `SETUP_NEW_USER` (`{"phone","displayName","role"}`) and run `createStaffUserFromProperty()`; the PIN appears once in the execution log; the property is deleted.
5. Fill `Plans` and `Groups` (weekday `MON..SUN`, time text `19:00`, `teacherUserId` from `Users`).
6. New Web App deployment; update Netlify `APPS_SCRIPT_URL` if the `/exec` URL changes; redeploy; set `VITE_APP_MODE=pilot` on the pilot site.

**Known gaps:**
- Old logins (`ALUMNO`/`RECEPCION` from the legacy model) no longer work; all users come from `Users`.
- Legacy `/inscripcion` page still calls `enrollment.create`, which does not exist (route redirects to `/registro-estudiante`; remove the dead call).
- In pilot mode `/student` still uses the legacy `student.summary`.
- Playwright smoke test (`docs/09` §8) not written yet.
- 12 open business questions in `docs/09` §10 (validity on late payment, receipt book vs system numbering, make-up limits, student PINs, etc.).

---

## Pilot Prototype v0.2 — Gestión, payments, rooms, consent (previous)

**Pivot, 2026-08-13:** further on-site discovery at Alma de Tango validated a
broader, more accurate pilot scope than the teacher-attendance-first framing
below (decisions #23–#32 above). **This section supersedes "Controlled
attendance pilot" for near-term delivery** — that section's backend commit
sequence from B3 onward is paused; B1–B2 (the `Salones`/`AsistenciaClase`/
`Confirmaciones` Sheets schema and the read-only `classes.roster` route)
remain valid groundwork but are not the near-term delivery vehicle. `/teacher`
stays a documented future route, not built in this iteration.

**Explicitly out of scope for this iteration:** backend, Sheets, Drive, Apps
Script, Netlify Functions, real authentication, QR, WhatsApp, payment
gateway, teacher module, CRM scoring, BI expansion. The v0.2 pilot prototype
is **frontend-only**, `juliandavidoviedo-alma-platform-demo` on
`feature/demo-v0.1`, shared in-memory mock state — no backend integration.

**Two required end-to-end scenarios** (both implemented and demo-verified):

1. Student reports a payment → Gestión sees it in the review queue → Jonathan
   assigns the sale consecutive and approves → the plan becomes `ACTIVE` for
   30 days from approval → the student sees the updated plan immediately.
2. Student confirms or cancels an upcoming class → Gestión and Admin
   immediately see the updated confirmation count and room occupancy; Gestión
   can perform the identical action on the student's behalf, audited.

**Alma loading feedback:** a reusable thin horizontal loader with an
inline-SVG minimalist dancer moving along it, black/white with a subtle gold
accent, `prefers-reduced-motion`-aware, CSS/inline SVG only, no dependency —
`src/components/ui/AlmaLoader.tsx` in the frontend repo.

**Minimal additions, deliberately not overbuilt:** online enrollment
(adult/minor + guardian, EPS, four-way consent, legal copy marked pending)
and a Gestión-only manual class restoration affordance (MEDICAL/CALAMITY,
audited). Neither has an admin-side review/reporting screen yet — out of
scope until the pilot needs one.

---

## Controlled attendance pilot (paused — see "Pilot Prototype v0.2" above)

**Pivot, 2026-08-10:** the concept is validated with Iván (director). The next
objective is a controlled production pilot with real academy data, scoped to
one specific operational problem: teachers lose class time taking attendance
manually. M4 multi-tenancy is deferred — single-tenant is fine for one
academy's pilot; the frozen 26-route contract already documents the intent to
scope to `tenantId` later without redesigning callers.

**Business acceptance criterion:** *"A teacher can close the attendance of
one real class in under 60 seconds, without calling roll, and reception/
direction immediately see the same authoritative result."*

**Domain:** see `docs/02-modelo-datos-sheets.md` §11 for the full schema —
new sheets `Salones`, `Confirmaciones`, `AsistenciaClase`; additive columns
`Profesores.usuarioId`, `Clases.salonId`; new `Config` key
`ATTENDANCE_CONSUMPTION_MODE`. Nothing existing is renamed; `Asistencias`/
`Paquetes`/`Puntos` are untouched until `ENFORCE` mode is explicitly enabled.

**Deferred out of pilot scope:** payment processing, package sales UI,
loyalty, WhatsApp bot, QR check-in, e-commerce, room rental, predictive AI,
multi-tenancy, full student CRM.

**Commit sequence:**

Backend (`Alma_de_Tango`):
1. `docs(sheets): define controlled-pilot attendance schema` — this commit.
2. `feat(classes): add rooms and read-only roster` — `Salones`,
   `Profesores.usuarioId`, `classes.roster` (read-only).
3. `feat(classes): add teacher-scoped today's classes` — `classes.today`.
4. `feat(attendance): add roster state transitions and audit` —
   `classes.markAllPresent` + `classes.setAttendance`, idempotent under
   `withLock_`, audited to `Log`.
5. `feat(attendance): add class closing in OBSERVE mode` —
   `classes.closeAttendance`: auto-`ABSENT` sweep, `Clases.estado →
   FINALIZADA`, **no** `recordAttendance_` call while `OBSERVE`.
6. `feat(admin): add attendance operations dashboard` —
   `admin.attendanceDashboard` (expected/confirmed/present, occupancy,
   no-show rate) — kept separate from `admin.kpis`.
7. `chore(security): move secrets to Script Properties` — `API_KEY`,
   `SECRETO_TOKEN`, `SECRETO_QR` out of `Config` into `PropertiesService`.
8. `infra: bootstrap real pilot spreadsheet and deploy Apps Script` — first
   real deployment; `ANYONE_ANONYMOUS` per decision #22.

Frontend (`juliandavidoviedo-alma-platform-demo`):
- F1 `feat(config): add demo/pilot API adapters` — `VITE_APP_MODE`,
  `pilot-api.ts` stub, `mock-api.ts` unchanged.
- F2 `feat(infra): add Netlify Apps Script proxy` — server-side only, holds
  `APPS_SCRIPT_URL`/`BACKEND_API_KEY`, never `VITE_*`.
- F3 `feat(teacher): add today's classes and attendance UX` — new
  `/teacher` route, the actual pilot deliverable.
- F4 `feat(reception): add class monitoring and corrections`.
- F5 `feat(admin): connect attendance operations dashboard`.

Pilot operation:
- P1 operate controlled real classes in `OBSERVE` mode.
- P2 enable `ENFORCE` (package consumption) only after attendance accuracy
  is validated in `OBSERVE`.

**Pilot metrics to capture** (structured data now, no analytics engine):
teacher attendance-close time, attendance accuracy, number of pilot classes
run through the platform, manual corrections count, expected vs. confirmed
vs. present, no-show rate, operational incidents.

**Rollback:** `AsistenciaClase`/`Confirmaciones`/`Salones` are new sheets;
rolling back means no longer routing teachers to `/teacher` — no data
migration needed, `Asistencias`/`Paquetes`/`Puntos` were never touched.

---

## Next recommended milestone (deferred behind the attendance pilot)

### M4 — Multi-tenancy, in this commit order

Each commit must pass syntax, route and architecture checks independently.
Do not squash.

1. `refactor(core): split Lib.gs into single-responsibility modules`
   → `core/SheetRepository.gs`, `core/Errors.gs`, `core/Crypto.gs`,
     `core/DateTime.gs`, `core/Logger.gs`, `core/Secrets.gs`
2. `feat(core): add tenant registry and context resolution`
3. `refactor(core): inject tenant repository into all handlers`
4. `feat(auth): scope session tokens to tenant`
5. `feat(triggers): iterate active tenants`
6. `docs(adr): record tenancy and secret-management decisions`

**PR title:** `refactor(core): restructure backend for multi-tenancy`

Commit 3 is the largest and the only one carrying real risk.

**Required tests before M4 is done:**

1. tenant A token + tenant B slug → `TENANT_MISMATCH`
2. tenant A token cannot reach tenant B's spreadsheet
3. inactive tenant → `TENANT_INACTIVE`
4. unknown slug → `TENANT_NOT_FOUND`
5. invalid token signature → `UNAUTHORIZED`
6. a trigger failure in tenant A does not stop tenant B
7. `grep` confirms no `SpreadsheetApp` outside core infrastructure

Only #1 and #2 really matter — they are the isolation guarantee.

---

## Open architectural decisions

| Question | Context | Impact |
|---|---|---|
| **Do sheet enum values stay Spanish forever?** | `ACTIVO`, `SIN_PAQUETE`, `PLATA` ship to the client as-is; the frontend owns display translation. Changing this means renaming stored data and touching Looker Studio. | Medium — decide before the frontend is built |
| **Where do `CONFLICT`-class errors go?** | `VALIDATION_ERROR` currently covers two genuine conflicts: "asistencia ya anulada" and "ya existe un alumno con ese teléfono". Reclassifying is a behavior change, not a rename. | Low |
| **Are `PACKAGE_EXPIRED` / `INVALID_REDEMPTION` needed?** | Not created — no current path distinguishes them. Add when a client behavior needs the distinction. | Low |
| **Tenant resolution for the front desk** | A staff member with accounts at two academies would need a tenant switcher. Not modelled. | Low until the second tenant |
| **Where do sheet-level API keys live post-M4?** | Decision 14 moves them to `PropertiesService`, but the naming convention (`TENANT_<ID>_API_KEY`) must survive a tenant ID change. | Medium — settle during M4 commit 2 |
| **Does the MVP ship one tenant or many?** | Assumed: architecture ready, runtime single-tenant. Never explicitly confirmed. | High if wrong — changes M4 scope by 2–3 weeks |

---

## Known risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| **The front desk reverts to the notebook** | High | The week of parallel operation in the roadmap is non-negotiable. The panel must visibly save them work. |
| **Initial data migration is underestimated** | High | 6–8 hours with the receptionist present. Direction signs off on a cutoff date. |
| **Nothing has ever run** | High | The backend has never executed against a real spreadsheet. Syntax and contract tests prove structure, not behavior. First deploy will surface real bugs. |
| **M4 commit 3 touches every handler** | Medium | Smallest possible commits; isolation tests before merge. |
| **Points program cost runs away** | Medium | Cap at 3% of monthly revenue, 12-month expiry, reviewed at close. |
| **Older students never adopt the portal** | Medium | Manual check-in never goes away; the QR works from the native camera. |
| **Apps Script concurrency ceiling** | Medium | `LockService` plus a defined migration threshold. |
| **Single technical dependency** | Medium | Everything documented here and in `docs/`; Sheets stays readable without code. |
| **Lovable free tier throttles the build** | Low | ~USD 25 for one month, then export to GitHub and drop the dependency. |

---

## TODO

### Now — M4 multi-tenancy
- [ ] Confirm: MVP runtime is single-tenant, architecture multi-tenant
- [ ] Split `Lib.gs` into `core/` single-responsibility modules
- [ ] `core/Secrets.gs` + documented secret naming convention
- [ ] Registry spreadsheet schema + tenant provisioning runbook (no UI)
- [ ] `core/Registry.gs` with `CacheService` and status revalidation
- [ ] `core/TenantContext.gs` — token wins over request, `TENANT_MISMATCH` on conflict
- [ ] Inject `ctx.repo` into every handler; remove all direct sheet access
- [ ] Scope session tokens to tenant
- [ ] Triggers iterate active tenants with per-tenant failure isolation
- [ ] Isolation tests 1–7
- [ ] `docs/09-multi-tenancy.md`, `docs/adr/0001`, `docs/adr/0002`
- [ ] Switch `appsscript.json` scope to `spreadsheets`

### Before first deploy
- [ ] Create the Alma de Tango spreadsheet with all 13 sheets
- [ ] Load catalogs: `TiposPaquete`, `Profesores`, `Horarios`, `Premios`, `Config`
- [ ] Migrate the student roster and current package balances
- [ ] Sheet data validation and conditional formatting
- [ ] Deploy as Web App, run `installTriggers()` once
- [ ] Smoke test with `curl -L`: login → summary → check-in

### Frontend
- [ ] Lovable project, prompts 0–9 from `docs/04`
- [ ] Verify prompts against the English contract before pasting
- [ ] Test on an old Android and an iPhone
- [ ] Connect the Lovable repo to GitHub on day one

### Operations
- [ ] Looker Studio, 4 pages
- [ ] Habeas data policy published (Ley 1581 de 2012)
- [ ] One-page offline contingency procedure for the front desk
- [ ] Week of parallel operation against the notebook

### Deferred
- [ ] Decide the fate of Spanish enum values on the wire
- [ ] Egress and teacher payroll modelling
- [ ] Booking with waitlist and a no-show policy
- [ ] Teacher portal

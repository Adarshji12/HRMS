# Mobile app build guide (read fully before writing code)

Goal: the mobile app (`mobile/`, React + Capacitor) must reach **desktop feature parity** for its modules:
every field, every list column's data, every detail section, and every action the desktop console
(`admin/`) offers — Add / View / Edit / Delete / Search / Filter / Sort / Export-where-sensible /
Approve / Reject / status changes — with phone-friendly UI. NOT a simplified summary. No dummy data.
Reuse the existing backend (`server/app/api/v1/*.py`); never change the server or `admin/`.

## How to work
1. Read the desktop screens listed in your assignment under `admin/src/pages/...` **fully**, plus the
   server routes/schemas they call (`server/app/api/v1/*.py`, `server/app/schemas/*.py`) so you know
   every field, validation, enum and permission rule. Desktop is the spec; copy its validations,
   required fields, dropdown sources, dependent dropdowns and business rules.
2. Build the mobile screens. Old simplified versions are in `mobile/src/old/` — mine them for
   endpoints already proven, then replace them with complete implementations.
3. Run `cd mobile && npx tsc --noEmit` until YOUR files are clean (other agents are editing other
   files concurrently — ignore errors in files you do not own, re-run later). Also try
   `npx vite build`.
4. Finish with a report: what each screen supports, anything from desktop you deliberately did not
   port and why (e.g. needs a desktop-only widget), and anything you could not verify.

## Ground rules
- Edit ONLY the files you own (listed in your assignment, plus new files inside your own folder
  `mobile/src/<module>/<yourpart>/`). Do NOT edit `kit.tsx`, `nav.tsx`, `ui.tsx`, `api.ts`,
  `styles.css`, `App.tsx`, `Icons.tsx`, `crm/index.tsx`, `hrms/index.tsx`, or other agents' files.
  If you need new styles, create `mobile/src/<module>/<yourpart>.css` and import it from your
  screen file (`import './leads.css'`); prefix every class with your module name (`ld-…`) so
  nothing collides. If you need a missing kit primitive, build a local one in your own folder.
- Your entry file keeps its exact path and `export default` signature (it is imported by
  `crm/index.tsx` / `hrms/index.tsx`). HRMS entries receive `{ user: User }`.
- Navigation = stack: `const { push, pop, replace } = useNav()` from `../nav`.
  `push(<LeadDetail id=… />)` opens a full-screen detail; back returns to the list with its search /
  filters / scroll intact (screens stay mounted). Every screen starts with `<Bar title=… right=…/>`
  (auto back button). Lists: `<SearchBar/>`, `<Chips/>` or filter `Sheet`, `<RecordCard/>`,
  `<LoadMore/>` (server pagination) and `<Fab/>` for Add. Detail: `<Section>`/`<KV>`/`<Tabs>`/
  `<ActionBar>`/`<Btn>`/`<Badge>`; destructive actions go through `<Confirm>`. Forms: `<FormScreen>`
  with `TextField/TextArea/SelectField/DateField/CheckField/FormGroup`, `need()` for validation (throws
  → shown at top of form), success → toast + pop + refresh the list via an `onDone` callback.
  Toasts: `useToast()`; row actions: `useAsync()`.
- Data: `import { api, qs, errText, fetchBlobUrl } from '../api'` — `api.get/post/put/patch/del/upload(FormData)`; paths are relative to `/api/v1` exactly like the desktop's `api` client (`admin/src/lib/api.ts`). Errors are `ApiError` with a readable `message`; `fetchBlobUrl(path)` fetches authenticated files.
- Money from HRMS/ERP endpoints is integer **paise** (use `money()` from `ui.tsx`); CRM sends rupee
  decimal strings (use `rupees()`). Dates: ISO; helpers `fmtDate/fmtDateTime/fmtTime/today` in `ui.tsx`.
- Respect permissions exactly as desktop does (role / data_scope / can_* flags on `User`, server-side
  denials come back as errors — show the message). Hide actions the user cannot perform.
- Loading / empty / error states everywhere (`Spinner`, `Empty`, `ErrorBox` in `ui.tsx`); refresh
  button in the Bar (`IconBtn icon="refresh"`); pull data again after every mutation.
- Style: use existing classes/tokens (navy/cyan theme, `var(--action)`, `var(--card)` …). No new
  npm dependencies. Mobile first: no horizontal overflow, inputs ≥ 44px tall (already styled).
- Wide desktop tables become: card list (key fields) → full detail screen (EVERY field, grouped in
  sections, related records in Tabs/Sections, attachments openable via `<a href>` with auth where the
  desktop does it) → actions. Desktop column filters/sorting → a Filter sheet + sort select.
- Attachments/uploads: where desktop uploads files, implement with `<input type="file">` +
  FormData if the API accepts it; downloads via authenticated fetch → Blob → `URL.createObjectURL`.
- PDF/print outputs: if desktop builds PDFs client-side with jsPDF, skip and instead offer the
  server endpoint if one exists; otherwise report it as not ported.

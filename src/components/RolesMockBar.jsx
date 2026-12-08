import { IMPORT_MOCK, MOCK_STATES as IMPORT_STATES, importMockState, setImportMockState } from '../lib/socialImportApi'
import { FORCE_MOCK, MOCK_STATES, mockState, setMockState } from '../lib/rolesApi'

// ?rolesMock=1 only: a small picker for the preview state. Nothing in mock mode reaches the database.
const HIDE = typeof window !== 'undefined' && /[?&]rolesBar=0\b/.test(window.location.search) // read once: later navigation drops the query
export default function RolesMockBar() {
  if (IMPORT_MOCK && !HIDE) {
    return (
      <div className="fixed right-2 top-[calc(env(safe-area-inset-top)+4.5rem)] z-50 flex flex-col items-end gap-1" data-testid="import-mock-bar">
        {FORCE_MOCK && <RolesPicker />}
        <div className="flex items-center gap-1.5 rounded-full border border-primary/40 bg-ink/90 py-1 pl-3 pr-1 text-[11px] text-primary shadow-lg backdrop-blur">
          <span className="font-semibold">Import</span>
          <select value={importMockState()} onChange={e => setImportMockState(e.target.value)} aria-label="Import preview state" className="min-h-[32px] rounded-full bg-raised px-2 text-[11px] text-foreground">
            {IMPORT_STATES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>
    )
  }
  if (!FORCE_MOCK || HIDE) return null
  return (
    <div className="fixed right-2 top-[calc(env(safe-area-inset-top)+4.5rem)] z-50 flex items-center gap-1.5 rounded-full border border-primary/40 bg-ink/90 py-1 pl-3 pr-1 text-[11px] text-primary shadow-lg backdrop-blur" data-testid="roles-mock-bar">
      <span className="font-semibold">Preview</span>
      <select value={mockState()} onChange={e => setMockState(e.target.value)} aria-label="Preview state"
        className="min-h-[32px] rounded-full bg-raised px-2 text-[11px] text-foreground">
        {MOCK_STATES.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
    </div>
  )
}

function RolesPicker() {
  return (
    <div className="flex items-center gap-1.5 rounded-full border border-primary/40 bg-ink/90 py-1 pl-3 pr-1 text-[11px] text-primary shadow-lg backdrop-blur">
      <span className="font-semibold">Access</span>
      <select value={mockState()} onChange={e => setMockState(e.target.value)} aria-label="Preview state" className="min-h-[32px] rounded-full bg-raised px-2 text-[11px] text-foreground">
        {MOCK_STATES.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
    </div>
  )
}

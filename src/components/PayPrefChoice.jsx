import { PAY_PREFS } from '../lib/rsvp'

// Two equal chips: "Pay Now" | "Pay Later". Neither is preselected. mode 'submit' = inside the reserve form, each chip reserves with
// that choice (one tap). mode 'pick' = changes the choice on an existing reservation. A preference only; nothing is paid here.
export default function PayPrefChoice({ value = null, onPick, disabled = false, mode = 'pick', className = '' }) {
  return (
    <div className={`grid grid-cols-2 gap-3 ${className}`} role="group" aria-label="Pay Now or Pay Later" data-testid="pay-pref">
      {PAY_PREFS.map(([k, label]) => {
        const on = value === k
        return (
          <button key={k} type={mode === 'submit' ? 'submit' : 'button'} disabled={disabled} onClick={() => onPick?.(k)}
            aria-pressed={mode === 'pick' ? on : undefined} data-testid={`pay-pref-${k}`}
            className={`flex min-h-[3rem] items-center justify-center rounded-[0.8rem] text-[0.95rem] font-semibold tracking-tight transition active:scale-[0.98] disabled:opacity-60 ${
              on ? 'bg-[rgb(232_186_48/0.92)] text-[#17120a] shadow-[inset_0_1px_0_rgb(255_255_255/0.28)]'
                 : 'border border-primary/50 bg-primary/10 text-primary'}`}>
            {label}
          </button>
        )
      })}
    </div>
  )
}

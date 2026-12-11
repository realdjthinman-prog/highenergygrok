import { useEffect, useState } from 'react'
import { Section } from './EditUi'

// One collapsible block of a form, drawn exactly like the Edit screen's sections (round gold icon, title, one-line summary, chevron):
// Create and Edit are the same screen. Closed: the title and a one-line summary of the current values. Tap to open and edit.
// `problem` (a missing required value or a validation error) opens it by itself and keeps it open; `check` puts the small amber dot on
// a section whose value the flyer reading was unsure about. The children are only rendered while open, so the page stays short; the
// form state lives in the parent and is not lost when a section closes.
export default function FormSection({ id, icon, title, summary, problem = false, check = false, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen || problem)
  useEffect(() => { if (problem) setOpen(true) }, [problem])
  return (
    <Section id={id} icon={icon} title={title} summary={summary} open={open || problem} onToggle={() => setOpen(o => !o)} marked={!problem && check} problem={problem}>
      <div className="space-y-3 px-3 py-3">{children}</div>
    </Section>
  )
}

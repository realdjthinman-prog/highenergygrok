import { useState } from 'react'

// An image that tries each source in turn (the group's photo, then the first part's flyer) and disappears if none load.
export default function MemorialImage({ sources, ...props }) {
  const list = (sources || []).filter(Boolean).filter((s, i, a) => a.indexOf(s) === i)
  const [i, setI] = useState(0)
  if (i >= list.length) return null
  return <img {...props} src={list[i]} onError={() => setI(n => n + 1)} />
}

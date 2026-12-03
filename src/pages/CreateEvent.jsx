import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useNavigate } from 'react-router-dom'

export default function CreateEvent() {
  const nav = useNavigate()
  const [step, setStep] = useState(1)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [form, setForm] = useState({
    title: '',
    event_date: '',
    start_time: '',
    end_time: '',
    venue: '',
    venue_address: '',
    description: '',
    ticket_url: '',
    age_restriction: '',
    dress_code: '',
    promoter: '',
  })
  const [tiers, setTiers] = useState([{ name: 'General Admission', price: 0, quantity: 100 }])
  const [performers, setPerformers] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [partial, setPartial] = useState(false)

  async function onFile(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setFile(f)
    setPreview(URL.createObjectURL(f))
    setStep(2)
    await analyzeFlyer(f)
  }

  async function analyzeFlyer(imageFile) {
    setAnalyzing(true)
    setError('')
    setPartial(false)
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(imageFile)
      })

      const url = 'https://amcigukirevotwxzjlxq.supabase.co/functions/v1/analyse-flyer'
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA',
          'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'
        },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: imageFile.type || 'image/jpeg'
        })
      })

      const text = await res.text()
      if (!res.ok) throw new Error(`Function returned ${res.status}: ${text}`)

      const data = JSON.parse(text)
      if (data.error) throw new Error(data.error)

      setForm(prev => ({
        ...prev,
        title: data.title || '',
        event_date: data.event_date || '',
        start_time: data.start_time || '',
        end_time: data.end_time || '',
        venue: data.venue || '',
        venue_address: data.venue_address || '',
        description: data.description || '',
        ticket_url: data.ticket_url || '',
        age_restriction: data.age_restriction || '',
        dress_code: data.dress_code || '',
        promoter: data.promoter || '',
      }))

      if (Array.isArray(data.ticket_pricing_tiers) && data.ticket_pricing_tiers.length > 0) {
        setTiers(data.ticket_pricing_tiers)
      }

      if (Array.isArray(data.performers)) {
        setPerformers(data.performers)
      }

      setPartial(!!data._partial)
      setStep(3)
    } catch (err) {
      console.error(err)
      setError(err.message || 'Analysis failed')
      setStep(3)
    } finally {
      setAnalyzing(false)
    }
  }

  function updateField(key, value) {
    setForm(prev => ({ ...prev, [key]: value }))
  }

  function updateTier(i, field, value) {
    const next = [...tiers]
    next[i][field] = field === 'name' ? value : Number(value)
    setTiers(next)
  }

  async function publish() {
    if (!file) return setError('Flyer is required')
    setLoading(true)
    setError('')
    try {
      const ext = file.name.split('.').pop()
      const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      const { error: upErr } = await supabase.storage.from('flyers').upload(path, file)
      if (upErr) throw upErr
      const { data: urlData } = supabase.storage.from('flyers').getPublicUrl(path)

      const event = {
        title: form.title,
        description: form.description || null,
        flyer_url: urlData.publicUrl,
        venue: form.venue,
        venue_address: form.venue_address || null,
        event_date: form.event_date,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        ticket_url: form.ticket_url || null,
        ticket_pricing_tiers: tiers,
        ticketing_mode: tiers.some(t => t.price > 0) ? 'in_app' : 'display',
        status: 'active',
        promoter: form.promoter || null,
        performers: performers.length ? performers : null,
        age_restriction: form.age_restriction || null,
        dress_code: form.dress_code || null,
      }

      const { error: insErr } = await supabase.from('events').insert(event)
      if (insErr) throw insErr
      nav('/')
    } catch (err) {
      setError(err.message || 'Failed to create event')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="max-w-2xl mx-auto">
      <h1 className="text-3xl font-bold text-pink-500 mb-2">Create Event</h1>
      <p className="text-gray-400 mb-6 text-sm">Step {step} of 4</p>

      {step === 1 && (
        <div className="space-y-4">
          <div className="border-2 border-dashed border-pink-500/50 rounded-2xl p-12 text-center cursor-pointer bg-zinc-900/40" onClick={() => document.getElementById('flyer').click()}>
            <p className="text-xl">Click here to upload flyer</p>
            <p className="text-gray-400 mt-2 text-sm">or drag & drop</p>
          </div>
          <input id="flyer" type="file" accept="image/*" className="block w-full text-sm text-gray-400" onChange={onFile} />
        </div>
      )}

      {step === 2 && (
        <div className="text-center py-16">
          <div className="text-4xl mb-4">✨</div>
          <p className="text-xl">Reading your flyer…</p>
          <p className="text-gray-400 mt-2 text-sm">Extracting title, tiers, venue and details</p>
          {analyzing && <p className="mt-4 text-pink-400 animate-pulse">Analyzing with Grok…</p>}
          {error && <p className="mt-4 text-red-400 text-sm max-w-md mx-auto">{error}</p>}
        </div>
      )}

      {step === 3 && (
        <div className="space-y-5">
          {partial && <p className="text-amber-400 text-sm">Some fields may be incomplete — please review carefully.</p>}
          {preview && <img src={preview} className="w-full max-h-80 object-contain rounded-xl bg-zinc-900" />}

          <input value={form.title} onChange={e => updateField('title', e.target.value)} placeholder="Event title *" className="w-full bg-zinc-800 rounded-xl px-4 py-3" required />
          <div className="grid grid-cols-2 gap-4">
            <input type="date" value={form.event_date} onChange={e => updateField('event_date', e.target.value)} className="bg-zinc-800 rounded-xl px-4 py-3" required />
            <input type="time" value={form.start_time} onChange={e => updateField('start_time', e.target.value)} className="bg-zinc-800 rounded-xl px-4 py-3" />
          </div>
          <input value={form.venue} onChange={e => updateField('venue', e.target.value)} placeholder="Venue *" className="w-full bg-zinc-800 rounded-xl px-4 py-3" required />
          <input value={form.venue_address} onChange={e => updateField('venue_address', e.target.value)} placeholder="Address" className="w-full bg-zinc-800 rounded-xl px-4 py-3" />
          <textarea value={form.description} onChange={e => updateField('description', e.target.value)} placeholder="Description" rows={3} className="w-full bg-zinc-800 rounded-xl px-4 py-3" />

          <input value={form.ticket_url} onChange={e => updateField('ticket_url', e.target.value)} placeholder="Ticket URL (if external)" className="w-full bg-zinc-800 rounded-xl px-4 py-3" />
          <input value={form.promoter} onChange={e => updateField('promoter', e.target.value)} placeholder="Promoter" className="w-full bg-zinc-800 rounded-xl px-4 py-3" />
          <div className="grid grid-cols-2 gap-4">
            <input value={form.age_restriction} onChange={e => updateField('age_restriction', e.target.value)} placeholder="Age (e.g. 21+)" className="bg-zinc-800 rounded-xl px-4 py-3" />
            <input value={form.dress_code} onChange={e => updateField('dress_code', e.target.value)} placeholder="Dress code" className="bg-zinc-800 rounded-xl px-4 py-3" />
          </div>

          {performers.length > 0 && (
            <div className="text-sm text-gray-300">
              <span className="text-gray-500">Performers: </span>{performers.join(', ')}
            </div>
          )}

          <div className="border border-zinc-700 rounded-2xl p-4">
            <div className="flex justify-between mb-3">
              <span className="font-medium">Ticket Tiers</span>
              <button type="button" onClick={() => setTiers([...tiers, { name: 'Tier', price: 0, quantity: 50 }])} className="text-sm text-pink-400">+ Add</button>
            </div>
            {tiers.map((t, i) => (
              <div key={i} className="grid grid-cols-12 gap-2 mb-2 text-sm">
                <input value={t.name} onChange={e => updateTier(i, 'name', e.target.value)} className="col-span-5 bg-zinc-800 rounded-lg px-3 py-2" placeholder="Tier name" />
                <input type="number" value={t.price} onChange={e => updateTier(i, 'price', e.target.value)} className="col-span-3 bg-zinc-800 rounded-lg px-3 py-2" />
                <input type="number" value={t.quantity} onChange={e => updateTier(i, 'quantity', e.target.value)} className="col-span-3 bg-zinc-800 rounded-lg px-3 py-2" />
                <button type="button" onClick={() => setTiers(tiers.filter((_, idx) => idx !== i))} className="text-red-400">✕</button>
              </div>
            ))}
          </div>

          <div className="flex gap-3">
            <button onClick={() => setStep(1)} className="px-6 py-3 bg-zinc-700 rounded-xl">Back</button>
            <button onClick={() => setStep(4)} className="flex-1 bg-pink-600 py-3 rounded-xl font-semibold">Review & Confirm</button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-6">
          {preview && <img src={preview} className="w-full max-h-64 object-contain rounded-xl" />}
          <div className="bg-zinc-900 rounded-2xl p-5 space-y-2 text-sm">
            <p><span className="text-gray-400">Title:</span> {form.title || '—'}</p>
            <p><span className="text-gray-400">Date:</span> {form.event_date || '—'}</p>
            <p><span className="text-gray-400">Time:</span> {form.start_time || '—'}</p>
            <p><span className="text-gray-400">Venue:</span> {form.venue || '—'}</p>
            <p><span className="text-gray-400">Ticket URL:</span> {form.ticket_url || '—'}</p>
            <p><span className="text-gray-400">Tiers:</span> {tiers.map(t => `${t.name} ($${t.price})`).join(', ')}</p>
          </div>
          {error && <p className="text-red-400 text-sm">{error}</p>}
          <div className="flex gap-3">
            <button onClick={() => setStep(3)} className="px-6 py-3 bg-zinc-700 rounded-xl">Edit</button>
            <button onClick={publish} disabled={loading} className="flex-1 bg-pink-600 py-3 rounded-xl font-semibold">
              {loading ? 'Publishing…' : 'Confirm & Publish'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  getPromoterSocialEvent,
  startPromoterSocialConnect,
  disconnectPromoterSocialAccount,
  fetchTikTokCreatorInfo,
  publishPromoterSocialPost,
  checkPromoterSocialPostStatus,
  defaultTikTokSettings,
  validateTikTokForm,
  tiktokDisclosureLabel,
  platformDisplayName,
  TIKTOK_PRIVACY_LABELS,
  TIKTOK_MUSIC_POLICY_URL,
  TIKTOK_BRANDED_CONTENT_POLICY_URL,
} from '../lib/promoterSocialApi'

const STATUS_TONE = {
  posted: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/40',
  processing: 'bg-amber-500/15 text-amber-300 ring-amber-400/40',
  posting: 'bg-white/10 text-gray-200 ring-white/20',
  failed: 'bg-red-500/15 text-red-300 ring-red-400/40',
}

function accountHandle(acc) {
  if (acc.platform === 'instagram' || acc.platform === 'tiktok') {
    return acc.username ? `@${String(acc.username).replace(/^@/, '')}` : acc.display_name
  }
  return acc.display_name || acc.external_account_id
}

export default function PromoterSocialShare() {
  const { id: eventId } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [eventData, setEventData] = useState(null)
  const [mediaOptions, setMediaOptions] = useState([])
  const [accounts, setAccounts] = useState([])
  const [posts, setPosts] = useState([])
  const [providers, setProviders] = useState({ meta: false, tiktok: false })
  const [dryRun, setDryRun] = useState(false)

  const [selectedAccountIds, setSelectedAccountIds] = useState([])
  const [selectedMediaUrl, setSelectedMediaUrl] = useState('')
  const [caption, setCaption] = useState('')
  const [tiktokSettings, setTiktokSettings] = useState(defaultTikTokSettings)
  const [tiktokCreatorInfo, setTiktokCreatorInfo] = useState(null)
  const [tiktokInfoLoading, setTiktokInfoLoading] = useState(false)
  const [tiktokInfoError, setTiktokInfoError] = useState(null)

  const [connecting, setConnecting] = useState('')
  const [disconnectingId, setDisconnectingId] = useState('')
  const [posting, setPosting] = useState(false)
  const [postBanner, setPostBanner] = useState(null)
  const [checkingPostId, setCheckingPostId] = useState('')

  const connectedParam = searchParams.get('connected')
  const socialErrorParam = searchParams.get('social_error')

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const data = await getPromoterSocialEvent(eventId)
      setEventData(data.event)
      setMediaOptions(data.media_options || [])
      setAccounts(data.accounts || [])
      setPosts(data.posts || [])
      setProviders(data.providers || { meta: false, tiktok: false })
      setDryRun(Boolean(data.dry_run))
      setCaption(prev => prev || data.suggested_caption || '')
      setSelectedMediaUrl(prev => {
        if (prev && (data.media_options || []).some(m => m.url === prev)) return prev
        return data.media_options?.[0]?.url || ''
      })
    } catch (e) {
      setLoadError(e)
    } finally {
      setLoading(false)
    }
  }, [eventId])

  useEffect(() => { load() }, [load])

  const selectedMedia = useMemo(
    () => mediaOptions.find(m => m.url === selectedMediaUrl) || mediaOptions[0] || null,
    [mediaOptions, selectedMediaUrl]
  )

  const selectedTikTokAccount = useMemo(
    () => accounts.find(a => a.platform === 'tiktok' && selectedAccountIds.includes(a.id)) || null,
    [accounts, selectedAccountIds]
  )

  // Fetch TikTok creator_info whenever a TikTok account is selected (audit requirement)
  useEffect(() => {
    let active = true
    if (!selectedTikTokAccount) {
      setTiktokCreatorInfo(null)
      setTiktokInfoError(null)
      return () => { active = false }
    }
    setTiktokInfoLoading(true)
    setTiktokInfoError(null)
    fetchTikTokCreatorInfo(selectedTikTokAccount.id)
      .then(res => {
        if (!active) return
        setTiktokCreatorInfo(res.creator_info)
        // Reset any interaction toggle disabled by creator_info
        setTiktokSettings(prev => ({
          ...prev,
          allow_comment: res.creator_info?.comment_disabled ? false : prev.allow_comment,
          allow_duet: res.creator_info?.duet_disabled ? false : prev.allow_duet,
          allow_stitch: res.creator_info?.stitch_disabled ? false : prev.allow_stitch,
        }))
      })
      .catch(e => {
        if (!active) return
        setTiktokCreatorInfo(null)
        setTiktokInfoError(e.message || 'Could not load TikTok creator settings')
      })
      .finally(() => { if (active) setTiktokInfoLoading(false) })
    return () => { active = false }
  }, [selectedTikTokAccount])

  const toggleAccount = (id) => {
    setSelectedAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const handleConnect = async (provider) => {
    setConnecting(provider)
    setPostBanner(null)
    try {
      const returnTo = `/me/events/${encodeURIComponent(eventId)}/share`
      const res = await startPromoterSocialConnect(provider, returnTo)
      if (res?.authorize_url) window.location.assign(res.authorize_url)
    } catch (e) {
      setPostBanner({ tone: 'error', text: e.message || 'Could not start account connection.' })
      setConnecting('')
    }
  }

  const handleDisconnect = async (accountId) => {
    setDisconnectingId(accountId)
    setPostBanner(null)
    try {
      await disconnectPromoterSocialAccount(accountId)
      setSelectedAccountIds(prev => prev.filter(id => id !== accountId))
      await load()
      setPostBanner({ tone: 'info', text: 'Account disconnected and stored access token deleted.' })
    } catch (e) {
      setPostBanner({ tone: 'error', text: e.message || 'Could not disconnect account.' })
    } finally {
      setDisconnectingId('')
    }
  }

  const tiktokErrors = useMemo(
    () => (selectedTikTokAccount ? validateTikTokForm(tiktokSettings, tiktokCreatorInfo) : []),
    [selectedTikTokAccount, tiktokSettings, tiktokCreatorInfo]
  )

  const canSubmit = !posting
    && selectedAccountIds.length > 0
    && Boolean(selectedMedia)
    && caption.length <= 2200
    && (!selectedTikTokAccount || (!tiktokInfoLoading && !tiktokInfoError && tiktokErrors.length === 0))

  const handlePublish = async (e) => {
    e.preventDefault()
    if (!canSubmit || !selectedMedia) return
    setPosting(true)
    setPostBanner(null)
    try {
      const res = await publishPromoterSocialPost({
        event_id: eventId,
        account_ids: selectedAccountIds,
        caption,
        media_kind: selectedMedia.kind,
        media_url: selectedMedia.url,
        tiktok_settings: selectedTikTokAccount ? tiktokSettings : null,
      })
      setPosts(res.posts || [])
      const okCount = (res.results || []).filter(r => r.status === 'posted' || r.status === 'processing').length
      const failCount = (res.results || []).filter(r => r.status === 'failed').length
      if (failCount === 0) {
        setPostBanner({
          tone: 'success',
          text: res.dry_run
            ? `Dry run complete for ${okCount} account(s). No real posts were published.`
            : `Submitted to ${okCount} account(s). TikTok and Instagram Reels may take a few minutes to appear on your profile.`,
        })
      } else {
        setPostBanner({
          tone: 'error',
          text: `${okCount} succeeded, ${failCount} failed. Check per-network status below.`,
        })
      }
    } catch (err) {
      setPostBanner({ tone: 'error', text: err.message || 'Publishing failed.' })
    } finally {
      setPosting(false)
    }
  }

  const handleCheckStatus = async (postId) => {
    setCheckingPostId(postId)
    try {
      const res = await checkPromoterSocialPostStatus(eventId, postId)
      if (res?.post) {
        setPosts(prev => prev.map(p => (p.id === postId ? res.post : p)))
      }
    } catch (e) {
      setPostBanner({ tone: 'error', text: e.message || 'Could not refresh status.' })
    } finally {
      setCheckingPostId('')
    }
  }

  const clearQueryBanner = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('connected')
    next.delete('count')
    next.delete('social_error')
    setSearchParams(next, { replace: true })
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-8 text-sm text-gray-400">
        Loading share composer...
      </main>
    )
  }

  if (loadError) {
    const isGated = loadError.code === 'feature_disabled' || loadError.code === 'not_in_allowlist'
    return (
      <main className="mx-auto max-w-2xl px-4 py-8">
        <Link to="/me/events" className="text-sm text-brand hover:underline">&larr; Back to My Events</Link>
        <div className="mt-4 rounded-card border border-white/10 bg-surface p-5">
          <h1 className="text-lg font-semibold">{isGated ? 'Promoter social posting is in limited review' : 'Could not load share composer'}</h1>
          <p className="mt-2 text-sm text-gray-300">{loadError.message}</p>
        </div>
      </main>
    )
  }

  const disclosurePreview = tiktokDisclosureLabel(tiktokSettings)

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/me/events" className="text-sm text-brand hover:underline">&larr; Back to My Events</Link>
        {dryRun && (
          <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-400/40">
            Dry-run mode (test only)
          </span>
        )}
      </div>

      <header className="mt-3">
        <h1 className="text-2xl font-bold tracking-tight">Share to my accounts</h1>
        <p className="mt-1 text-sm text-gray-400">
          Post <span className="font-medium text-foreground">{eventData?.title}</span> directly to your connected Facebook Pages, Instagram professional accounts, and TikTok.
        </p>
      </header>

      {(connectedParam || socialErrorParam) && (
        <div className={`mt-4 flex items-start justify-between gap-3 rounded-card border px-4 py-3 text-sm ${socialErrorParam ? 'border-red-400/40 bg-red-500/10 text-red-200' : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200'}`}>
          <span>
            {connectedParam === 'meta' && 'Connected your Facebook Page / Instagram account.'}
            {connectedParam === 'tiktok' && 'Connected your TikTok account.'}
            {socialErrorParam && `Could not connect account (${socialErrorParam.replace(/_/g, ' ')}).`}
          </span>
          <button type="button" onClick={clearQueryBanner} className="text-xs underline">Dismiss</button>
        </div>
      )}

      {postBanner && (
        <div
          role="status"
          className={`mt-4 rounded-card border px-4 py-3 text-sm ${postBanner.tone === 'error' ? 'border-red-400/40 bg-red-500/10 text-red-200' : postBanner.tone === 'success' ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200' : 'border-white/15 bg-surface text-gray-200'}`}
        >
          {postBanner.text}
        </div>
      )}

      {/* 1. Connected Accounts */}
      <section className="mt-6 rounded-card border border-white/10 bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">1. Connected accounts</h2>
            <p className="text-xs text-gray-400">Tokens are encrypted on our server and never shared with your browser. Nothing posts until you click Post now.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!providers.meta || connecting !== ''}
              onClick={() => handleConnect('meta')}
              className="touch rounded-control bg-brand/20 px-3 text-xs font-semibold text-brand ring-1 ring-brand/40 disabled:opacity-50"
            >
              {connecting === 'meta' ? 'Connecting...' : '+ Connect Facebook & Instagram'}
            </button>
            <button
              type="button"
              disabled={!providers.tiktok || connecting !== ''}
              onClick={() => handleConnect('tiktok')}
              className="touch rounded-control bg-white/10 px-3 text-xs font-semibold text-foreground ring-1 ring-white/20 disabled:opacity-50"
            >
              {connecting === 'tiktok' ? 'Connecting...' : '+ Connect TikTok'}
            </button>
          </div>
        </div>

        {accounts.length === 0 ? (
          <p className="mt-4 rounded-control border border-dashed border-white/15 px-3 py-4 text-center text-sm text-gray-400">
            No social accounts connected yet. Connect a Facebook Page, Instagram professional account, or TikTok account above.
          </p>
        ) : (
          <ul className="mt-4 space-y-2">
            {accounts.map(acc => {
              const checked = selectedAccountIds.includes(acc.id)
              const expired = acc.status === 'expired' || acc.status === 'revoked'
              return (
                <li key={acc.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-control border px-3 py-2.5 ${checked ? 'border-brand/60 bg-brand/10' : 'border-white/10 bg-raised/60'}`}>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={expired}
                      onChange={() => toggleAccount(acc.id)}
                      className="h-4 w-4 accent-brand"
                    />
                    {acc.avatar_url && (
                      <img src={acc.avatar_url} alt="" className="h-8 w-8 rounded-full object-cover" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{accountHandle(acc)}</span>
                      <span className="block text-xs text-gray-400">
                        {platformDisplayName(acc.platform)}
                        {expired && ' · Session expired — reconnect'}
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={disconnectingId === acc.id}
                    onClick={() => handleDisconnect(acc.id)}
                    className="rounded-control px-2.5 py-1 text-xs text-gray-300 ring-1 ring-white/15 hover:bg-white/10"
                  >
                    {disconnectingId === acc.id ? 'Removing...' : 'Disconnect'}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* 2. Composer */}
      <form onSubmit={handlePublish} className="mt-6 space-y-5 rounded-card border border-white/10 bg-surface p-4">
        <h2 className="text-base font-semibold">2. Choose media &amp; caption</h2>

        {/* Media picker + preview */}
        {mediaOptions.length === 0 ? (
          <p className="text-sm text-amber-300">Add a flyer image or animated flyer MP4 to this event before posting.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <p className="text-xs font-medium text-gray-300">Event media</p>
              {mediaOptions.map(opt => (
                <label
                  key={opt.url}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-control border px-3 py-2 text-sm ${selectedMedia?.url === opt.url ? 'border-brand/60 bg-brand/10' : 'border-white/10 bg-raised/50'}`}
                >
                  <input
                    type="radio"
                    name="event-media"
                    checked={selectedMedia?.url === opt.url}
                    onChange={() => setSelectedMediaUrl(opt.url)}
                    className="accent-brand"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
            {selectedMedia && (
              <div className="overflow-hidden rounded-control border border-white/10 bg-black/50">
                <p className="border-b border-white/10 px-3 py-1.5 text-xs text-gray-400">Content preview</p>
                {selectedMedia.kind === 'video' ? (
                  <video
                    src={selectedMedia.url}
                    poster={selectedMedia.poster_url || undefined}
                    controls
                    muted
                    playsInline
                    className="max-h-72 w-full object-contain"
                  />
                ) : (
                  <img
                    src={selectedMedia.url}
                    alt={eventData?.title || 'Event flyer preview'}
                    className="max-h-72 w-full object-contain"
                  />
                )}
              </div>
            )}
          </div>
        )}

        {/* Caption */}
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="promoter-social-caption" className="text-xs font-medium text-gray-300">Caption</label>
            <span className={`text-xs ${caption.length > 2200 ? 'text-red-300' : 'text-gray-400'}`}>
              {caption.length} / 2200
            </span>
          </div>
          <textarea
            id="promoter-social-caption"
            rows={5}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            className="mt-1.5 w-full rounded-control border border-white/15 bg-ink px-3 py-2 text-sm text-foreground focus:border-brand focus:outline-none"
            placeholder="Write your post caption..."
          />
        </div>

        {/* 3. TikTok Audit-Required Settings */}
        {selectedTikTokAccount && (
          <div className="space-y-4 rounded-card border border-white/15 bg-ink/80 p-4" data-testid="tiktok-settings-panel">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">TikTok publishing settings</h3>
                <p className="text-xs text-gray-400">
                  Posting as <span className="font-medium text-foreground">{tiktokCreatorInfo?.creator_nickname || accountHandle(selectedTikTokAccount)}</span>
                </p>
              </div>
              {tiktokCreatorInfo?.max_video_post_duration_sec && selectedMedia?.kind === 'video' && (
                <span className="text-xs text-gray-400">
                  Max video length: {Math.floor(tiktokCreatorInfo.max_video_post_duration_sec / 60)}m
                </span>
              )}
            </div>

            {tiktokInfoLoading && <p className="text-xs text-gray-400">Loading your TikTok creator settings...</p>}
            {tiktokInfoError && <p className="text-xs text-red-300">{tiktokInfoError}</p>}

            {tiktokCreatorInfo && (
              <>
                {/* Privacy Level — NO default value */}
                <div>
                  <label htmlFor="tiktok-privacy" className="block text-xs font-medium text-gray-300">
                    Who can view this post <span className="text-red-300">*</span>
                  </label>
                  <select
                    id="tiktok-privacy"
                    value={tiktokSettings.privacy_level}
                    onChange={(e) => setTiktokSettings(prev => ({ ...prev, privacy_level: e.target.value }))}
                    className="mt-1 w-full rounded-control border border-white/15 bg-surface px-3 py-2 text-sm text-foreground"
                    required
                  >
                    <option value="">Select privacy level...</option>
                    {(tiktokCreatorInfo.privacy_level_options || []).map(opt => {
                      const blockedByBranded = opt === 'SELF_ONLY' && tiktokSettings.commercial_content && tiktokSettings.brand_content
                      return (
                        <option key={opt} value={opt} disabled={blockedByBranded}>
                          {TIKTOK_PRIVACY_LABELS[opt] || opt}{blockedByBranded ? ' (unavailable for Branded Content)' : ''}
                        </option>
                      )
                    })}
                  </select>
                </div>

                {/* Interaction Toggles — unchecked by default, disabled if creator_info disables them */}
                <div>
                  <p className="text-xs font-medium text-gray-300">Allow users to</p>
                  <div className="mt-2 flex flex-wrap gap-4 text-sm">
                    <label className={`flex items-center gap-2 ${tiktokCreatorInfo.comment_disabled ? 'opacity-50' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        checked={tiktokSettings.allow_comment}
                        disabled={tiktokCreatorInfo.comment_disabled}
                        onChange={(e) => setTiktokSettings(prev => ({ ...prev, allow_comment: e.target.checked }))}
                        className="accent-brand"
                      />
                      <span>Comment{tiktokCreatorInfo.comment_disabled ? ' (disabled in TikTok settings)' : ''}</span>
                    </label>
                    {selectedMedia?.kind === 'video' && (
                      <>
                        <label className={`flex items-center gap-2 ${tiktokCreatorInfo.duet_disabled ? 'opacity-50' : 'cursor-pointer'}`}>
                          <input
                            type="checkbox"
                            checked={tiktokSettings.allow_duet}
                            disabled={tiktokCreatorInfo.duet_disabled}
                            onChange={(e) => setTiktokSettings(prev => ({ ...prev, allow_duet: e.target.checked }))}
                            className="accent-brand"
                          />
                          <span>Duet{tiktokCreatorInfo.duet_disabled ? ' (disabled in TikTok settings)' : ''}</span>
                        </label>
                        <label className={`flex items-center gap-2 ${tiktokCreatorInfo.stitch_disabled ? 'opacity-50' : 'cursor-pointer'}`}>
                          <input
                            type="checkbox"
                            checked={tiktokSettings.allow_stitch}
                            disabled={tiktokCreatorInfo.stitch_disabled}
                            onChange={(e) => setTiktokSettings(prev => ({ ...prev, allow_stitch: e.target.checked }))}
                            className="accent-brand"
                          />
                          <span>Stitch{tiktokCreatorInfo.stitch_disabled ? ' (disabled in TikTok settings)' : ''}</span>
                        </label>
                      </>
                    )}
                  </div>
                </div>

                {/* Commercial Content Disclosure — off by default */}
                <div className="border-t border-white/10 pt-3">
                  <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={tiktokSettings.commercial_content}
                      onChange={(e) => {
                        const on = e.target.checked
                        setTiktokSettings(prev => ({
                          ...prev,
                          commercial_content: on,
                          brand_organic: on ? prev.brand_organic : false,
                          brand_content: on ? prev.brand_content : false,
                        }))
                      }}
                      className="mt-0.5 accent-brand"
                    />
                    <span>
                      <span className="font-medium">Disclose commercial content</span>
                      <span className="block text-xs text-gray-400">Turn on if this post promotes yourself, a business, or a third-party brand.</span>
                    </span>
                  </label>

                  {tiktokSettings.commercial_content && (
                    <div className="mt-3 ml-6 space-y-2 text-sm">
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={tiktokSettings.brand_organic}
                          onChange={(e) => setTiktokSettings(prev => ({ ...prev, brand_organic: e.target.checked }))}
                          className="mt-0.5 accent-brand"
                        />
                        <span>
                          <span className="font-medium">Your brand</span>
                          <span className="block text-xs text-gray-400">You are promoting yourself or your own business.</span>
                        </span>
                      </label>
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={tiktokSettings.brand_content}
                          onChange={(e) => {
                            const checked = e.target.checked
                            setTiktokSettings(prev => ({
                              ...prev,
                              brand_content: checked,
                              privacy_level: checked && prev.privacy_level === 'SELF_ONLY' ? '' : prev.privacy_level,
                            }))
                          }}
                          className="mt-0.5 accent-brand"
                        />
                        <span>
                          <span className="font-medium">Branded content</span>
                          <span className="block text-xs text-gray-400">You are promoting another brand or a third party (cannot be Private).</span>
                        </span>
                      </label>
                      {disclosurePreview && (
                        <p className="text-xs text-brand">{disclosurePreview}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Required TikTok Consent Text */}
                <div className="border-t border-white/10 pt-3">
                  <label className="flex cursor-pointer items-start gap-2.5 text-xs text-gray-200">
                    <input
                      type="checkbox"
                      checked={tiktokSettings.consent_accepted}
                      onChange={(e) => setTiktokSettings(prev => ({ ...prev, consent_accepted: e.target.checked }))}
                      className="mt-0.5 accent-brand"
                      required
                    />
                    <span>
                      By posting, you agree to TikTok&apos;s{' '}
                      {tiktokSettings.commercial_content && tiktokSettings.brand_content && (
                        <>
                          <a href={TIKTOK_BRANDED_CONTENT_POLICY_URL} target="_blank" rel="noreferrer" className="text-brand underline">
                            Branded Content Policy
                          </a>
                          {' '}and{' '}
                        </>
                      )}
                      <a href={TIKTOK_MUSIC_POLICY_URL} target="_blank" rel="noreferrer" className="text-brand underline">
                        Music Usage Confirmation
                      </a>.
                    </span>
                  </label>
                </div>

                {tiktokErrors.length > 0 && (
                  <p className="text-xs text-amber-300">{tiktokErrors[0]}</p>
                )}
              </>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-gray-400">
            Selected: {selectedAccountIds.length} account{selectedAccountIds.length === 1 ? '' : 's'}
          </p>
          <button
            type="submit"
            disabled={!canSubmit}
            className="touch rounded-control bg-brand px-5 text-sm font-semibold text-ink disabled:opacity-40"
          >
            {posting ? 'Posting...' : dryRun ? 'Test post (dry run)' : 'Post now'}
          </button>
        </div>
      </form>

      {/* 3. Post History */}
      <section className="mt-6 rounded-card border border-white/10 bg-surface p-4">
        <h2 className="text-base font-semibold">Post history for this event</h2>
        {posts.length === 0 ? (
          <p className="mt-2 text-sm text-gray-400">No posts sent for this event yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-white/10">
            {posts.map(p => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.account_label || platformDisplayName(p.platform)}</span>
                    <span className="text-xs text-gray-400">{platformDisplayName(p.platform)} · {p.media_kind === 'video' ? 'Video' : 'Image'}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_TONE[p.status] || STATUS_TONE.posting}`}>
                      {p.dry_run && p.status === 'posted' ? 'Dry run' : p.status}
                    </span>
                  </div>
                  {p.error_message && <p className="mt-1 text-xs text-red-300">{p.error_message}</p>}
                  <p className="mt-0.5 text-xs text-gray-500">
                    {p.created_at ? new Date(p.created_at).toLocaleString() : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {p.status === 'processing' && (
                    <button
                      type="button"
                      disabled={checkingPostId === p.id}
                      onClick={() => handleCheckStatus(p.id)}
                      className="rounded-control px-2.5 py-1 text-xs text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/10"
                    >
                      {checkingPostId === p.id ? 'Checking...' : 'Check status'}
                    </button>
                  )}
                  {p.permalink && (
                    <a
                      href={p.permalink}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-control px-2.5 py-1 text-xs text-brand ring-1 ring-brand/40 hover:bg-brand/10"
                    >
                      View post &rarr;
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}

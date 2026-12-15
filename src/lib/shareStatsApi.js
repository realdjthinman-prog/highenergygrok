// The ONE module the share-results screens talk to: admin_share_breakdown (admins) and my_share_stats (the signed-in promoter / DJ), from migration
// 20270108000000_share_attribution.sql. Errors are thrown as the PostgREST error; isMissingRpc() says the SQL is not applied yet (the screens hide / explain).
import { supabase } from './supabase'

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return Array.isArray(data) ? data : []
}
export const loadShareBreakdown = (days = 90, eventId = null) => rpc('admin_share_breakdown', { p_days: days, p_event_id: eventId })
export const loadMyShareStats = (days = 90, eventId = null) => rpc('my_share_stats', { p_days: days, p_event_id: eventId })
export const isMissingRpc = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42501' || /could not find the function|permission denied/i.test(e.message || ''))

// The ONE module the admin Analytics page talks to: the two admin RPCs from migration 20270103000000_action_tracking.sql.
// Errors are thrown as the PostgREST error. Calls use the signed-in user's session; both RPCs refuse non-admins.
import { supabase } from './supabase'

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}
export const loadSummary = (days) => rpc('admin_action_summary', { p_days: days * 2 })
export const loadTopEvents = (action, days, limit = 10) => rpc('admin_action_top_events', { p_action: action, p_days: days, p_limit: limit })
export const isMissingRpc = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message || ''))
// Paid tickets (migration 20270104000000_ticket_sales_summary.sql). Missing until that SQL is applied: the page hides those parts.
export const loadSales = (days) => rpc('admin_ticket_sales_summary', { p_days: days * 2 })
export const loadSalesTop = (days, limit = 10) => rpc('admin_ticket_sales_top_events', { p_days: days, p_limit: limit })

export const loadCheckoutConversion = (days, limit = 20) => rpc('admin_checkout_conversion', { p_days: days, p_limit: limit })

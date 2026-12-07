/**
 * Resolves the active Supabase server secret key (`sb_secret_...`) from `SUPABASE_SECRET_KEYS`
 * (or fallback `SUPABASE_SECRET_KEY`).
 *
 * Zero-downtime rotation order:
 * 1. Any non-`default` named `sb_secret_...` key in `SUPABASE_SECRET_KEYS` (prefers newly
 *    rotated keys such as `supabase_secret_keys` / `qc_form_uat` while legacy `default` is
 *    still present during the `pasang baru -> uji -> matikan lama` window).
 * 2. `default` key in `SUPABASE_SECRET_KEYS`.
 * 3. `SUPABASE_SECRET_KEY` fallback (local/testing).
 */
export function resolveSupabaseSecretKey(env) {
  const raw = env('SUPABASE_SECRET_KEYS') || '{}'
  let parsed = {}
  try {
    const obj = JSON.parse(raw)
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) parsed = obj
  } catch {
    return ''
  }

  for (const [name, value] of Object.entries(parsed)) {
    if (name !== 'default' && typeof value === 'string' && value.startsWith('sb_secret_')) {
      return value
    }
  }
  if (typeof parsed.default === 'string' && parsed.default.startsWith('sb_secret_')) {
    return parsed.default
  }
  const fallback = env('SUPABASE_SECRET_KEY') || ''
  return typeof fallback === 'string' && fallback.startsWith('sb_secret_') ? fallback : ''
}

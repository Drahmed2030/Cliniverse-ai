import { supabase } from '../../supabase'
import { reviewerFeatureAccess } from '../../lib/reviewerFeatureAccess'
import { releaseEnvironment } from '../../lib/releaseEnvironment'

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' }
  const environment = releaseEnvironment(process.env)
  if (environment !== 'preview' && environment !== 'production') return Response.json({ allowed: false }, { status: 404, headers })
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
  if (!token) return Response.json({ allowed: false }, { status: 401, headers })
  try {
    const { data, error } = await supabase.auth.getUser(token)
    const allowed = !error && reviewerFeatureAccess(environment ?? undefined, data.user)
    return Response.json({ allowed }, { status: allowed ? 200 : 403, headers })
  } catch {
    return Response.json({ allowed: false }, { status: 503, headers })
  }
}

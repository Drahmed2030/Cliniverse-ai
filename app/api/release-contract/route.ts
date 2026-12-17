import { NextResponse } from 'next/server'
import { releaseCommit, releaseEnvironment } from '../../lib/releaseEnvironment'

export const dynamic = 'force-dynamic'

export function GET() {
  return NextResponse.json(
    {
      product: 'Cliniverse AI',
      channel: 'apple-v1',
      commit: releaseCommit(process.env),
      environment: releaseEnvironment(process.env),
    },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    },
  )
}

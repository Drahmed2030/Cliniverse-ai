import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'

// Narrow release: this page drives the NeuraOps AI auto-responder, which is closed in the release lane.
// Visible only in local development and Vercel previews.
export default function DemoLayout({ children }: { children: ReactNode }) {
  if (process.env.VERCEL_ENV !== 'preview' && process.env.NODE_ENV !== 'development') notFound()
  return children
}

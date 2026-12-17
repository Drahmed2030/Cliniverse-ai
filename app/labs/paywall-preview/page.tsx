import { notFound } from 'next/navigation'
import PaywallPreviewClient from './PaywallPreviewClient'

/** Visual-QA only. 404 in production, same gate as the other labs review pages. */
export default function PaywallPreviewPage() {
  if (process.env.VERCEL_ENV !== 'preview' && process.env.NODE_ENV !== 'development') notFound()
  return <PaywallPreviewClient />
}

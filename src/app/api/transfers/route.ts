import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import {
  TransferActionError,
  autoPairTransfers,
  getTransferInbox,
  linkTransfer,
  markTransactions,
  unpairTransfer,
} from '@/lib/transfers/server'

export const maxDuration = 60

/** The Transfers page: what needs a decision, and what was paired automatically. */
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return NextResponse.json(await getTransferInbox(userId))
  } catch (error) {
    console.error('GET /api/transfers error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('run') }),
  z.object({ action: z.literal('link'), outId: z.string().uuid(), inId: z.string().uuid() }),
  z.object({ action: z.literal('unpair'), pairId: z.string().uuid() }),
  z.object({ action: z.literal('mark'), ids: z.array(z.string().uuid()).min(1).max(1000), as: z.enum(['external', 'untracked']) }),
])

export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const parsed = actionSchema.safeParse(await request.json())
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const a = parsed.data

    switch (a.action) {
      case 'run':
        return NextResponse.json(await autoPairTransfers(userId))
      case 'link':
        return NextResponse.json({ pairId: await linkTransfer(userId, a.outId, a.inId) })
      case 'unpair':
        return NextResponse.json({ updated: await unpairTransfer(userId, a.pairId) })
      case 'mark':
        return NextResponse.json({ updated: await markTransactions(userId, a.ids, a.as) })
    }
  } catch (error) {
    if (error instanceof TransferActionError) return NextResponse.json({ error: error.message }, { status: 400 })
    console.error('POST /api/transfers error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

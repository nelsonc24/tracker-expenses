import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { getUserAccountsWithBalance } from '@/lib/db-utils'

// Get all accounts for mobile
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const userAccounts = await getUserAccountsWithBalance(userId)

    const formatted = userAccounts.map(a => ({
      id: a.id,
      name: a.name,
      institution: a.institution,
      accountType: a.accountType,
      // Current balance: entered balance plus transactions after its date
      balance: a.calculatedBalance,
      currency: a.currency,
      isActive: a.isActive,
      metadata: a.metadata
    }))

    return NextResponse.json(formatted)
  } catch (error) {
    console.error('[Mobile Accounts Error]:', error)
    return NextResponse.json({ 
      error: 'Failed to fetch accounts' 
    }, { status: 500 })
  }
}

import { NextRequest, NextResponse } from 'next/server'
import { currentUser } from '@clerk/nextjs/server'
import { getAccountById, updateAccount, deleteAccount } from '@/lib/db-utils'
import { isValidIsoDate, todayInAppTimeZone } from '@/lib/account-balance'

interface RouteParams {
  params: Promise<{
    id: string
  }>
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const user = await currentUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const account = await getAccountById(id, user.id)

    if (!account) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 })
    }

    return NextResponse.json(account)
  } catch (error) {
    console.error('Error fetching account:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const user = await currentUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { name, institution, accountType, accountNumber, bsb, balance, balanceAsOf, isActive, metadata } = body

    // Validate required fields
    if (name && name.trim().length === 0) {
      return NextResponse.json({ error: 'Account name is required' }, { status: 400 })
    }

    if (institution && institution.trim().length === 0) {
      return NextResponse.json({ error: 'Institution is required' }, { status: 400 })
    }

    if (accountType && !['checking', 'savings', 'credit', 'investment', 'loan'].includes(accountType)) {
      return NextResponse.json({ error: 'Invalid account type' }, { status: 400 })
    }

    if (balanceAsOf !== undefined && balanceAsOf !== null && !isValidIsoDate(balanceAsOf)) {
      return NextResponse.json({ error: 'Balance date must be YYYY-MM-DD' }, { status: 400 })
    }

    const updateData: Record<string, string | boolean | null | undefined> = {}
    if (name !== undefined) updateData.name = name
    if (institution !== undefined) updateData.institution = institution
    if (accountType !== undefined) updateData.accountType = accountType
    if (accountNumber !== undefined) updateData.accountNumber = accountNumber
    if (bsb !== undefined) updateData.bsb = bsb
    if (balance !== undefined) {
      updateData.balance = balance?.toString()
      // A new balance is the bank balance on the given day; default to today.
      updateData.balanceAsOf = balanceAsOf ?? todayInAppTimeZone()
    } else if (balanceAsOf !== undefined) {
      updateData.balanceAsOf = balanceAsOf
    }
    if (isActive !== undefined) updateData.isActive = isActive
    if (metadata !== undefined) updateData.metadata = metadata

    const { id } = await params
    const account = await updateAccount(id, user.id, updateData)

    if (!account) {
      return NextResponse.json({ error: 'Account not found or failed to update' }, { status: 404 })
    }

    return NextResponse.json(account)
  } catch (error) {
    console.error('Error updating account:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const user = await currentUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const success = await deleteAccount(id, user.id)

    if (!success) {
      return NextResponse.json({ error: 'Account not found or failed to delete' }, { status: 404 })
    }

    return NextResponse.json({ message: 'Account deleted successfully' })
  } catch (error) {
    console.error('Error deleting account:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

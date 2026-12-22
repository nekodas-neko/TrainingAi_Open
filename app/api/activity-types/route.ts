import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { withNoStore } from '@/lib/api/no-store'

async function getHandler() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const repo = await getRepository()
  const activityTypes = await repo.listActivityTypes()
  return NextResponse.json({ activityTypes }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export const GET = withNoStore(getHandler)

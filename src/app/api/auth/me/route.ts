import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/guard';
import { apiHandler } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    return NextResponse.json({ user });
  });
}

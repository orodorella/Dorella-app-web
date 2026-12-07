import { NextResponse } from 'next/server';
import { proxyHeaders } from '@/lib/proxy-headers';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export async function POST(request: Request) {
  const body = await request.json();

  const apiRes = await fetch(`${API_URL}/api/auth/forgot-password`, {
    method: 'POST',
    headers: { ...proxyHeaders(request), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await apiRes.json();
  return NextResponse.json(data, { status: apiRes.status });
}

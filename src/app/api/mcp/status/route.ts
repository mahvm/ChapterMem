import { NextResponse } from 'next/server';
import { getMcpStatus } from '@/server/ai/mcp/status.ts';

export async function GET(): Promise<NextResponse> {
  const status = await getMcpStatus();
  return NextResponse.json(status);
}

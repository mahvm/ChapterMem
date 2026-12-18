import { NextResponse } from 'next/server';
import { listModelChoices } from '@/server/ai/model-catalog.ts';

export async function GET(): Promise<NextResponse> {
  const choices = await listModelChoices();
  return NextResponse.json({ choices });
}

'use server';

import { revalidatePath } from 'next/cache';
import { saveWritingTargets } from './writing-stats';

export type TargetsState = { error?: string; ok?: boolean } | null;

export async function saveTargets(
  _prev: TargetsState,
  formData: FormData,
): Promise<TargetsState> {
  const manualDaily = Number(String(formData.get('manualDaily') ?? '0').trim());
  const aiDaily = Number(String(formData.get('aiDaily') ?? '0').trim());

  if (
    !Number.isFinite(manualDaily) ||
    !Number.isFinite(aiDaily) ||
    manualDaily < 0 ||
    aiDaily < 0 ||
    manualDaily > 50000 ||
    aiDaily > 50000
  ) {
    return { error: '目标需为 0–50000 之间的数字' };
  }

  await saveWritingTargets({
    manualDaily: Math.floor(manualDaily),
    aiDaily: Math.floor(aiDaily),
  });

  revalidatePath('/stats');
  return { ok: true };
}

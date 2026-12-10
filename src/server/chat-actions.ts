'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createSession, deleteSession, renameSession } from './chat.ts';

export async function newChatSession(): Promise<void> {
  const session = await createSession();
  revalidatePath('/chat');
  redirect(`/chat?sid=${session.id}`);
}

export async function removeChatSession(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return;

  await deleteSession(id);
  revalidatePath('/chat');
  redirect('/chat');
}

export async function renameChatSession(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '').trim();
  const title = String(formData.get('title') ?? '').trim();
  if (!id) return;

  await renameSession(id, title.slice(0, 60));
  revalidatePath('/chat');
}

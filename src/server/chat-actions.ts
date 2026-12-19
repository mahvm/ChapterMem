'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createSession, deleteSession, renameSession, setSessionAgent } from './chat.ts';
import { getAgent } from './discussions.ts';

export async function newChatSession(formData: FormData): Promise<void> {
  const agentId = String(formData.get('agentId') ?? '').trim();
  if (!agentId) redirect('/chat?error=请先选择一个智能体');

  const agent = await getAgent(agentId);
  if (!agent) redirect('/chat?error=所选智能体不存在');

  const session = await createSession(agentId);
  revalidatePath('/chat');
  redirect(`/chat?sid=${session.id}`);
}

export async function setChatSessionAgentAction(formData: FormData): Promise<void> {
  const sessionId = String(formData.get('sessionId') ?? '').trim();
  const agentId = String(formData.get('agentId') ?? '').trim();
  if (!sessionId || !agentId) return;

  const agent = await getAgent(agentId);
  if (!agent) redirect('/chat?error=所选智能体不存在');

  await setSessionAgent(sessionId, agentId);
  revalidatePath('/chat');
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

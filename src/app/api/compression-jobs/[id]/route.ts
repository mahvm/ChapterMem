import { getJob } from '@/server/compression-jobs';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const job = await getJob(id);

  if (!job) return Response.json({ error: '任务不存在' }, { status: 404 });

  return Response.json(job, { headers: { 'Cache-Control': 'no-store' } });
}

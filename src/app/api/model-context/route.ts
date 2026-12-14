import { probeModelContext, knownModelContextLimit } from '@/server/ai/model-context';

export async function POST(request: Request) {
  try {
    const body = await request.json() as {
      baseUrl?: string;
      model?: string;
      apiKey?: string | null;
    };

    const baseUrl = String(body.baseUrl ?? '').trim();
    const model = String(body.model ?? '').trim();

    if (!baseUrl || !model) {
      return Response.json({ error: '缺少 baseUrl 或 model' }, { status: 400 });
    }

    const info = await probeModelContext({
      baseUrl,
      model,
      apiKey: body.apiKey ?? null,
    });

    return Response.json({
      ...info,
      knownLimit: knownModelContextLimit(model),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 500 });
  }
}

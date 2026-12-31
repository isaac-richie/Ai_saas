import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import { visioGate } from '@/core/services/visio/gate';
import {
  inspection,
  visualReport,
  visualInput,
  visualInstructions,
  validateReport,
} from '@/core/services/visio/vision';
import { readBoundedBody } from '@/core/utils/security/bounded-body';
import { resolveProductionModel } from '@/core/config/production-model-routing';

export const maxDuration = 60;

export async function POST(request: Request) {
  const blocked = await visioGate('inspect', 4);
  if (blocked) return blocked;
  const fail = (error: string, status: number) => Response.json({ error }, { status });
  if (!process.env.OPENAI_API_KEY) return fail('Visual review is unavailable on this server.', 503);
  let body;
  try {
    body = JSON.parse(await readBoundedBody(request, 3_500_000));
  } catch {
    return fail('Could not read the sampled frames.', 400);
  }
  const parsed = inspection.safeParse(body);
  if (!parsed.success) return fail('Invalid frame sequence. Try sampling again.', 400);
  try {
    const response = await new OpenAI({ maxRetries: 0, timeout: 45_000 }).responses.parse(
      {
        model: resolveProductionModel('continuity-reviewer').model,
        instructions: visualInstructions,
        store: false,
        max_output_tokens: 2200,
        input: [{ role: 'user', content: visualInput(parsed.data) }],
        text: { format: zodTextFormat(visualReport, 'visual_review') },
      },
      { signal: request.signal }
    );
    const checked = validateReport(response.output_parsed, parsed.data);
    if (response.status !== 'completed' || !checked.success)
      return fail('Incomplete review. Please retry.', 502);
    return Response.json({ report: checked.data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return fail('Visio could not finish the visual review. Please retry later.', 503);
  }
}

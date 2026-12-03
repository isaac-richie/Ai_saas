import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { StudioAdService } from '@/core/services/studio-ad/studio-ad.service';
import { checkStudioAdRateLimit } from '@/core/services/studio-ad/rate-limit';
import { studioAdCampaignRequestSchema } from '@/core/validation/studio-ad';
import { labelledCampaignReferences, missingReferenceMentions, missingReferenceMessage } from '@/core/validation/campaign-references';
import { createClient } from '@/infrastructure/supabase/server';
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from "@/core/services/beta-access"

export const runtime = 'nodejs';

function resolveStudioAdOpenAIKey(): { apiKey?: string; source?: 'env'; error?: string } {
  if (process.env.OPENAI_API_KEY) {
    return { apiKey: process.env.OPENAI_API_KEY, source: 'env' };
  }

  return {
    error: 'Assistant Director needs OPENAI_API_KEY in the server environment.',
  };
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }
    if (!(await hasBetaAccess(user.email))) {
      return NextResponse.json({ ok: false, error: BETA_LOCKED_MESSAGE }, { status: 403 });
    }

    const throttle = checkStudioAdRateLimit(`studio-ad-campaign:${user.id}`);
    if (!throttle.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Too many ad set requests. Please wait a moment and try again.',
        },
        {
          status: 429,
          headers: {
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(throttle.resetAt),
          },
        }
      );
    }

    const body = await request.json().catch(() => null);
    const input = studioAdCampaignRequestSchema.parse(body);
    // Rights are confirmed before any reference reaches the planner.
    for (const { ref } of labelledCampaignReferences(input.references)) {
      if (ref.assetPaths.some((path) => !path.startsWith(`${user.id}/`))) {
        return NextResponse.json({ ok: false, error: 'A campaign reference belongs to another account.' }, { status: 403 });
      }
      if (!ref.rightsConfirmed) {
        return NextResponse.json({ ok: false, error: ref.type === 'character'
          ? `Confirm you have permission to use ${ref.name}'s likeness before planning.`
          : `Confirm you own or are authorised to use the ${ref.name} images and branding before planning.` }, { status: 400 });
      }
    }
    // A tag like "Product 2" with no Product 2 attached would leave the planner guessing.
    const missing = missingReferenceMentions(input.userIntent, input.references);
    if (missing.length) return NextResponse.json({ ok: false, error: missingReferenceMessage(missing) }, { status: 400 });
    const resolvedKey = resolveStudioAdOpenAIKey();

    if (!resolvedKey.apiKey) {
      return NextResponse.json(
        { ok: false, error: resolvedKey.error || 'Assistant Director is missing an OpenAI key.' },
        { status: 400 }
      );
    }

    const service = new StudioAdService(resolvedKey.apiKey);
    const plan = await service.directCampaign(input);

    return NextResponse.json({
      ok: true,
      data: plan,
      engine: {
        provider: 'openai',
        model: process.env.STUDIO_AD_MODEL || 'gpt-5.5',
        keySource: resolvedKey.source,
      },
      rateLimit: {
        remaining: throttle.remaining,
        resetAt: throttle.resetAt,
      },
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Invalid ad set request.',
          issues: error.flatten(),
        },
        { status: 400 }
      );
    }

    const message = error instanceof Error ? error.message : 'Ad set planning failed.';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

'use server';
import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import { createClient } from '@/infrastructure/supabase/server';
import { hasBetaAccess } from '@/core/services/beta-access';
import { checkRateLimit } from '@/core/utils/security/rate-limit';
import { resolveProductionModel } from '@/core/config/production-model-routing';
import {
  ASTRA,
  discussion,
  directorCommand,
  creativeInstructions,
  creativeInput,
  direction,
  appendTurn,
  type Project,
} from '@/core/services/visio/director';
type Result =
  | { error: string }
  | { message: string }
  | { projects: Omit<Project, 'data'>[] }
  | { project: Project };
const storageError = 'Could not access saved discussions. Check the connection and migration 0076.';
const conflict =
  'This discussion changed or was deleted. Reopen the latest version before continuing.';
export async function directVisio(input: unknown): Promise<Result> {
  const parsed = directorCommand.safeParse(input);
  if (!parsed.success) return { error: 'Check the discussion and message length.' };
  const cmd = parsed.data;
  try {
    const db = await createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user || !(await hasBetaAccess(user.email)))
      return { error: 'Sign in with beta access to discuss a project.' };
    if (
      !checkRateLimit('visio-director:' + cmd.op + ':' + user.id, {
        max: cmd.op === 'talk' ? 10 : 20,
        windowMs: 60000,
      }).allowed
    )
      return { error: 'Please wait a minute before trying again.' };
    const table = () => db.from('visio_discussions');
    const own = () => table().select('id,title,revision,data').eq('user_id', user.id);
    if (cmd.op === 'list') {
      const { data, error } = await table()
        .select('id,title,revision')
        .eq('user_id', user.id)
        .order('updated_at', { ascending: false });
      return error ? { error: storageError } : { projects: data ?? [] };
    }
    if (cmd.op === 'delete') {
      const { data, error } = await table()
        .delete()
        .eq('user_id', user.id)
        .eq('id', cmd.id)
        .eq('revision', cmd.revision)
        .select('id')
        .maybeSingle();
      return error
        ? { error: storageError }
        : data
          ? { message: 'Discussion deleted.' }
          : { error: conflict };
    }
    if (cmd.op !== 'check' && cmd.id) {
      const { data, error } = await own().eq('id', cmd.id).maybeSingle();
      if (error) return { error: storageError };
      if (!data) return { error: conflict };
      const saved = discussion.parse(data.data);
      if (cmd.op === 'read') return { project: { ...data, data: saved } };
      if (cmd.revision !== data.revision) return { error: conflict };
      if (saved.turns.length >= 100)
        return { error: 'This discussion has 100 replies. Start a new one using the saved brief.' };
      return answer(cmd, saved);
    }
    if (cmd.op === 'read') return { error: conflict };
    if (cmd.op === 'check') {
      if (!process.env.OPENAI_API_KEY) return { error: 'OpenAI is not configured.' };
      const client = new OpenAI({ maxRetries: 0, timeout: 10000 });
      await client.models.retrieve(ASTRA);
      return {
        message:
          'GPT-6.3 Astra is visible to this key. A successful reply confirms generation access.',
      };
    }
    const { error } = await own().limit(0);
    if (error) return { error: storageError };
    return answer(cmd, null);

    async function answer(
      request: Extract<typeof cmd, { op: 'talk' }>,
      previous: Project['data'] | null
    ): Promise<Result> {
      if (!process.env.OPENAI_API_KEY) return { error: 'OpenAI is not configured.' };
      const model = request.premium ? ASTRA : resolveProductionModel('story-director').model;
      try {
        const prompt = creativeInput(previous, request.said, request.context)
        const response = await new OpenAI({ maxRetries: 0, timeout: 45000 }).responses.parse({
          model,
          store: false,
          max_output_tokens: 2200,
          instructions: request.spoken
            ? creativeInstructions + ' Live voice turn. Lead with the answer. Use one or two short spoken sentences, ideally under 160 characters. Keep memory compact and preserve all prior decisions.'
            : creativeInstructions,
          input: request.frames ? [{role:"user",content:[
            {type:"input_text",text:prompt},
            ...request.frames.flatMap(f=>[
              {type:"input_text" as const,text:"Playback at "+f.ms+" ms"},
              {type:"input_image" as const,image_url:f.image,detail:"low" as const}
            ])
          ]}] : prompt,
          text: { format: zodTextFormat(direction, 'creative_direction') },
        });
        if (!response.output_parsed)
          return { error: 'No complete direction returned. Please rephrase.' };
        const data = appendTurn(previous, request.said, response.output_parsed, model);
        const fields = { data, updated_at: new Date().toISOString() };
        const write = request.id
          ? table()
              .update({ ...fields, revision: request.revision + 1 })
              .eq('id', request.id)
              .eq('user_id', user!.id)
              .eq('revision', request.revision)
          : table().insert({
              ...fields,
              user_id: user!.id,
              title: Array.from(request.said).slice(0, 70).join(''),
            });
        const result = await write.select('id,title,revision').maybeSingle();
        if (result.error) return { error: storageError };
        if (!result.data) return { error: conflict };
        return { project: { ...result.data, data } };
      } catch (e) {
        return {
          error:
            e instanceof OpenAI.APIError && e.status === 429
              ? 'OpenAI is rate limited or out of quota. Try later.'
              : 'Director unavailable. Check model access or try the standard model.',
        };
      }
    }
  } catch (e) {
    return {
      error:
        e instanceof OpenAI.APIError && [403, 404].includes(e.status ?? 0)
          ? 'This key cannot see GPT-6.3 Astra.'
          : 'Could not complete the request. Check the connection and try again.',
    };
  }
}

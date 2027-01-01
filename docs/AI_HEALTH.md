# AI Health Monitor and reliability checks

Open **Inner Circle → AI Health Monitor** as a studio admin. Each request verifies the session and the admin allowlist before fetching balances or history. The page refreshes every minute while visible. Alerts appear in the dashboard and Vercel logs. No email or chat notifications are sent.

## Setup

1. Apply [migration 0077](../src/infrastructure/supabase/migrations/0077_ai_health.sql) to the target Supabase project. The service role stores only provider, environment, operation category or anonymous voice measurements, outcome, elapsed milliseconds and observation time. Without the table the dashboard shows a warning and only recent activity in its current server instance. Preview instances share the preview environment label.
2. Configure the server keys OPENAI_API_KEY, ELEVENLABS_API_KEY and KIE_AI_API_KEY. The ElevenLabs key needs speech, transcription and subscription read access. The [Kie balance endpoint](https://docs.kie.ai/common-api/get-account-credits) and [ElevenLabs subscription](https://elevenlabs.io/docs/api-reference/user/subscription/get) supply the two low balance warnings. Defaults are 250 Kie credits and 5,000 remaining ElevenLabs characters. Override using KIE_LOW_CREDITS and ELEVEN_LOW_CHARACTERS. OpenAI shows a public component feed plus observed quota errors. Check the actual balance in the OpenAI billing dashboard.
3. Use an independently funded OpenAI project key in ANIME_BACKUP_OPENAI_API_KEY for credit outages. A second key in the same exhausted organization may fail too. Set ANIME_BACKUP_MODEL to override the economy model for transient failures. The alternate handles the same structured brief and any remaining validation pass. A refusal, authentication failure or malformed request does not trigger failover.
4. Set CRON_SECRET for the scheduled daily balance check and seven-day event cleanup. The schedule in vercel.json runs in production. Preview testing must use an authenticated request. Keep credentials server-side. Redeploy after changing settings.

## Reading the monitor

The last hour is capped at 500 events. Node HTTP instrumentation measures time to response headers for recognized provider hosts. A failed task returned in a successful Kie response and a confirmed voice or planning quota error can add a separate incident. Those incidents have zero transport duration. HTTP success alone does not establish completion, transcription accuracy or playback. Missing observations are not a health guarantee.

## Acceptance checks

- Confirm that a guest cannot access the monitor or run its scheduled job. Check that a non-admin is redirected and an admin sees the correct environment.
- Under Visio settings run the local microphone check. With backup disabled, simulate an exhausted primary key. Then opt into ElevenLabs and repeat a full request. Only the completed request should go to backup and a draft should appear for review. No spoken approval can use this path. During playback interrupt, cancel, replay and navigate. Check the timing report and listen for duplicate audio.
- Save a sample plan version, change one shot, navigate back, reload and restore. Review approval must reset. Verify the other shots still use their existing keys. New plans and approvals also checkpoint the current plan. The last ten distinct plans live in this browser under the signed-in owner. A restore keeps the brief. Media URLs can expire.
- In production controls opt into automatic continuity checks for new results. Compare face, outfit, pose and contact. Select a correction, edit the text and check the quoted cost before submitting. A successful drawing replacement clears dependent animation. Redrawing only the opening retains the ending for reapproval. The last replaced take can be restored in the browser. A correction to the middle of a generated clip requires a new take of that shot.

## Visio voice performance

The authenticated browser posts one best-effort report at the end of each primary voice turn. The monitor reads these reports from migration 0077 alongside HTTP events. The operation field for Visio contains strictly validated timings and fixed diagnostic labels. No audio, transcripts, account identifiers or prompt text belong in reports. Vercel logs also carry the validated measurements under `[Visio performance]`. Treat these browser-reported values as diagnostics only. They cannot establish what a user said or authorize spending.

Check an automatic pause of 4.9–5.5 seconds, then measure recording stop to first reply playback. The latter includes transcript handoff and submission. Replies above 2,000 ms are flagged. A quick acknowledgement is excluded. Missing audio has no latency value. Interrupted playback is separate from capture failure. A submitted turn still pending at 90 seconds or page exit reports incomplete. An offline or blocked browser may never send a report.

[OpenAI status](https://status.openai.com/) covers Responses, Chat Completions, Images, Audio and Realtime. A missing component gives an incomplete reading. Only an observed credit_balance_exhausted error confirms depleted prepaid credits at the indicated time. An ordinary 429 may mean rate limiting. Check the [billing overview](https://platform.openai.com/settings/organization/billing/overview) for a current balance. No paid inference requests run to probe availability.

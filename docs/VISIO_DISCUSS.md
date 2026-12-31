# Visio creative discussions

## Release checklist

1. Apply `src/infrastructure/supabase/migrations/0076_visio_discussions.sql` to the target Supabase project once. Confirm row-level security is enabled. Use two separate beta accounts to verify that each sees only its own conversations.
2. Deploy with the existing server-side `OPENAI_API_KEY`. No key belongs in client settings. The standard discussion model uses the existing balanced story director route. The premium checkbox selects `gpt-6.3-astra` explicitly. No model substitution occurs if the premium request fails.
3. Sign in as a beta tester. Open Visio → Discuss → Check access. This queries the model record without requesting an inference and works independently of the discussions table. Model visibility alone does not verify billing or Responses API permission.
4. For a live paid smoke test, enable Astra and ask for two ideas for a 15-second perfume ad without dialogue. Confirm that the saved brief shows the requested model. Pick the second idea by voice. Confirm the next response stays in Discuss and does not launch a production job.
5. Reopen the discussion from another device. Reject an idea and check Brief & decisions. Try sending a message from a stale tab. It should request a reload, not overwrite the newer turn.
6. Use Review brief to create. Confirm that the brief is editable and nothing is submitted until Send. Delete the test conversation and verify that it disappears after refresh.

## Data and cost

A discussion is a standalone creative project. It does not import existing timeline or media state. The server saves successful text turns and an AI-maintained working brief in Supabase, up to 100 exchanges per discussion. The model receives the current message, latest brief, decisions, exclusions, unresolved questions and up to eight recent exchanges. The brief is editable on handoff. Review it for omissions. Saved history remains available until deleted or the account is removed. No raw audio is stored by the discussion action.

Model calls use store=false. Discuss can incur OpenAI usage and normal speech charges. No image or video generation tools are available to the discussion model. Stopping playback cannot cancel an already submitted server request. Check saved history before resending after a connection loss.

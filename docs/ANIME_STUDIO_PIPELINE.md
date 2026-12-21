# Visiowave Anime Studio • Production pipeline

**Design for review · v1 · No live generation required to read or test the baseline**

The first release must answer one question. Can a creator change a single shot without losing the same actor, costume, story, timing or paid work everywhere else?

Start with **Platform Seven**, a 15-second vertical scene. Once it passes a live review, extend it to 60 seconds and deliver a 4K master. Keep the feature behind an internal flag until the release checks below pass. The earlier product proposal describes the wider studio. This document governs the first implementation.

## 1. Evidence and limits

| Evidence | What it establishes | What remains open |
|---|---|---|
| Local HD pilot and UHD minute | Original vector artwork can be rendered at 24 fps for exactly 360 and 1,440 frames | Identity consistency across independently generated AI takes |
| [Offline test](../scripts/test-anime-pilot.mjs) | Both files decode, have the expected dimensions, duration, frame count and audio format, and sampled frames match the drawings within tolerance | Perceptual motion quality, dialogue sync, provider reliability and cloud render capacity |
| [Existing Reels director](../src/core/services/reels/director.ts) and [studio](../src/interface/components/reels/ReelStudio.tsx) | Cast portraits, prop text, revisions and reference-based stills already exist | Versioned assets, scene-to-scene state and end-frame review |
| [Reels actions](../src/core/actions/reels.ts) | Planning, optional narration and vertical timeline assembly exist. Current assembly mutes clip audio and sets 1080 × 1920 | Separate anime mix, UHD output and persistent job graph |

The local minute was drawn directly at UHD. It does not validate AI upscaling. A successful provider request alone never counts as a passed continuity test.

## 2. What the creator does

**Story → Cast & world → Shots → Watch**

1. Describe the scene, paste a script or attach references. Pick duration, look and aspect ratio. Default to 15 seconds during the pilot. Offer 15, 30, 45 and 60 seconds after qualification.
2. Review the proposed cast, location, story rules and critical reveals. Approve the look once. The creator can use their own assets.
3. Review the sequence of keyframes, motion and estimated spend. One primary action starts the approved batch. Each shot shows its status and any issue.
4. Play the cut with audio. Select a warning to loop one second on either side, step one frame, compare a reference, accept an intentional change or replace a take.
5. Approve the HD cut before paying for enhancement. Preserve the HD version if enhancement fails. Show Download only after the stored file passes verification.

Keep the preview visible. Put references, story rules and model details in a drawer. On mobile, show one edit sheet at a time. Do not launch a paid step through navigation, page load or a default selection.

## 3. Production sequence

| Stage | Work and output | Stop condition |
|---|---|---|
| Intake | Authenticate, check project membership and asset ownership, validate media by decoding, record intended use and consent | Unsupported, inaccessible or unauthorized input |
| Plan | Director returns typed scenes, roles, dialogue, action beats, shot lengths and story changes | Missing actor, impossible state change, missing reveal or invalid runtime |
| Cast | Save approved face, full body, outfit, location and prop designs as immutable versions | Ambiguous identity, missing mandatory reference or different outfits across views |
| Previsualize | Build timed shot cards and a low-cost preview. Tag each cut and preview the audio timing | Action cannot fit or references conflict |
| Quote | Resolve the actual model, input mode, generated seconds and maximum cost of each operation | Insufficient balance, unknown price, expired quote or unsupported combination |
| Keyframes | Generate or select approved poses with the required references. Review a contact sheet | Wrong character, outfit, object, camera axis or framing |
| Animate | Submit each authorized take once. Persist its task, copy successful media to private storage and probe it | Unknown submission outcome, invalid media or inadequate usable frames |
| Review | Inspect within-shot motion and each cut. Compare observed state with the storyboard | Unresolved critical issue or missing approval |
| Assemble | Trim by frame number, mix audio, composite exact lettering, preview and approve HD | Incorrect order, duration, audio, text or story state |
| Master | Enhance only approved shots if needed, rebuild overlays at target resolution, encode, decode and verify | Failed technical or visual check |
| Publish to project | Save a versioned export and issue an authenticated download link. No social posting | Missing file or invalid ownership |

Planning and keyframes can themselves cost credits. Quote and authorize them separately before their first paid call. The batch approval covers only the listed operations and their upper bound.

## 4. Platform Seven as a repeatable test

Use half-open frame ranges. Frame 72 belongs to the second shot. All timing is in integer frames at 24 fps.

| Frames | Shot | Required evidence |
|---|---|---|
| 0–71 | Lift the cup | Adult courier, short black bob, brass pin on her anatomical left, teal coat, cream letter with red seal |
| 72–143 | Break seal and unfold | Same sleeve and paper. Match the hand movement across the angle change. The seal breaks once |
| 144–215 | Overhead insert | “PLATFORM SEVEN. MIDNIGHT.” visible for at least 48 uninterrupted frames without fingers or captions covering it |
| 216–287 | Reaction | Same face and pin. Her gaze moves toward the clock. The reverse of the open page may face camera |
| 288–359 | Run toward station | Same coat and open note, visible running motion, stable travel direction and a recognizable platform sign |

The source can be longer than the edit. Five five-second sources would mean 25 billable source seconds for a 15-second cut if all five are generated. Quote actual source lengths. A locally composited insert may avoid a generation entirely.

For the minute, use 0–5 seconds for the mirrored clock, 5–15 for the discovery, 15–25 for unfolding, 25–30 for the insert, 30–40 for the reaction, 40–55 for the run and 55–60 for the early reflection. These are beats, each of which may contain several shots. Validate the actual edit after trimming and overlap. At 24 fps the 30- and 45-second options require 720 and 1,080 frames.

## 5. Story Bible and reference handling

Keep identity, clothing, pose and visual style independent. Attach the selected actor and outfit to every relevant shot. A motion reference controls gesture or camera movement only. An art reference describes original linework, shading and color. A location reference fixes entrances, background landmarks and the lighting direction. Audio has a named speaker and permitted use.

Each rule records scope, precondition, event, resulting state, severity and any approved exception. Store planned and observed state separately. Missing visual evidence means unknown. A hidden pin does not prove the pin moved.

| Rule | Example failure | Repair |
|---|---|---|
| Pin stays on the actor’s left | Pin switches sides without a reflection | Compare anatomical side against pose, then revise the affected frame |
| Sealed → broken → open | Intact wax seal reappears on the unfolded page | Return to the last approved prop state |
| Knowledge follows the reveal | Courier names the platform before reading | Replan the dialogue before animation |
| Only reflections can arrive early | Physical courier appears twice | Restrict the exception to the mirror region and final beat |

**Example of the proposed shot record** — IDs below represent project-owned version records. The server resolves them to media only when a job starts.

```json
{
  "shot": "insert",
  "revision": 3,
  "frames": [144, 216],
  "cut": "match-action",
  "references": {
    "actor": "courier-v1",
    "outfit": "teal-v1",
    "prop": "open-letter-v2",
    "location": "cafe-v1"
  },
  "before": { "seal": "broken", "knowsPlatform": false },
  "event": "read-letter",
  "after": { "seal": "broken", "knowsPlatform": true },
  "overlay": { "text": "PLATFORM SEVEN. MIDNIGHT.", "minReadableFrames": 48 }
}
```

Only approval advances canonical state. Changing an outfit creates a new version. Show which later shots depend on it before changing anything. Keep earlier episodes and unrelated takes intact. If a change affects timing, recalculate dependent audio and captions even when the visuals are reusable.

## 6. Model routing and shot direction

- Reuse the structured Director through a provider interface. Validate output before queueing media. Treat instructions inside uploaded material as story content.
- Start with the existing reference-aware still path. Generate separate face and full-body images so a waist-up portrait cannot accidentally define the entire wardrobe. The [Kie adapter](../src/infrastructure/ai/providers/kie.provider.ts) currently slices Nano Banana inputs to eight. Reject excess mandatory inputs before that step.
- Compare the existing Fast Video route with Seedance on identical approved keyframes. Record actual model, settings, source dimensions and latency. Verify supported inputs and current price before submission.
- Use a first frame for a simple action, first and last frames for a required end pose, or multimodal references for freer choreography. The current Seedance adapter separates frame and reference modes. Never silently discard an asset. If both are essential, composite the references into an approved keyframe or split the action.
- Prompt for movement, timing and camera behavior. Example — “She lifts the cup, pauses, then looks down. Camera stays level. The folded note remains flat.” Preserve identity via approved references.
- Render the message as exact lettering on a tracked page or steady insert. Check the final crop, perspective, contrast and reading time. A model-generated approximation of mandatory words fails review.

## 7. Motion and transition review

**Inside the shot.** Decode every frame for timestamps, corrupt frames, exposure spikes, unexpected freezes and repeated frames. Compare adjacent frames after accounting for camera movement. Sample poses at the beginning, middle, end, occlusions and unusual changes. Flag line shimmer, identity drift, hand errors and unintended shape changes. Deliberate held drawings, blinks and impact frames need context. The offline pilot’s duplicate-frame assertion applies to this fixture only.

**At a cut.** Compare the last usable outgoing pose and first usable incoming pose. Check hand occupancy, motion direction and speed, eyeline, position, light and prop state. Continue a motion from an approved end pose when the angle stays fixed. For a reverse angle, rebuild the view from the same world state. For a time jump, declare the permitted changes. Reuse original design references throughout to prevent accumulated drift.

**Repair order.** Retrim → adjust edit or overlay → replace a keyframe → regenerate the affected take. A paid repair needs remaining explicit approval. Never use a dissolve to conceal a changed face. A reviewer must clear every critical warning and inspect every pilot cut. Automated similarity scores alone cannot approve a scene.

## 8. Durable jobs and credit safety

Use the existing Supabase project as the ownership boundary. Add versioned records for assets, plans, shot revisions, take attempts, review decisions and export manifests. Keep a durable operation ledger linking reservations, provider tasks and saved results. Enforce ownership on reads and writes, including storage. Keep keys and signed URLs out of client logs. Browser state is a cache.

Each operation has a unique project, revision, stage, shot and attempt key. A double-click returns the same operation. A deliberate new take gets a new attempt. Changes to an approved plan invalidate the old quote.

1. In one transaction validate the quote and budget, claim the operation and reserve quota. Separate provider balance from the creator’s allowance.
2. A worker leases the job and submits it. Store the provider task ID immediately. Use provider idempotency when available.
3. If submission times out after it might have reached the provider, mark **Checking submission**. Reconcile before sending again. When no lookup exists, require review rather than risking a second charge.
4. Callbacks, polling and recovery share one conditional finalizer. Verify callback authenticity or confirm status server-side. Reject mismatched tasks and ignore duplicate completions.
5. Persist and probe the media before marking it usable. Retry a failed download without buying another generation. Settle once. Release the hold on confirmed technical failure. Track unknown outcomes until reconciled under a defined expiry policy.
6. Cancellation stops unsent operations. Show any in-flight work separately. A late success must never replace a newer approved take.

Audit [Quick Image](../src/core/actions/quick-image.ts), [Fast Video](../src/core/actions/fast-video.ts), [billing](../src/core/services/billing.ts) and [background completion](../src/core/services/background-takes.ts) first. Existing actions already reserve or settle quota. Assign one owner for each operation. Do not wrap them in a second billing layer. In particular, Quick Image currently commits when task attachment fails. Resolve that case before a live batch.

| Fault to inject | Required behavior |
|---|---|
| Two tabs submit the same shot | One reservation and one provider submission |
| Worker dies after submission | Recover known task or reconcile the unknown outcome without auto-resubmission |
| Callback and poll finish together | One saved take and one settlement |
| Reference expires or belongs to another account | Refresh only owned media or reject before spending |
| Balance runs out mid-batch | Pause unsent shots, retain completed work and show remaining estimate |
| Render fails at the final step | Resume from saved media. No new AI generation |
| Creator edits during a render | Save the old result under its revision. Leave current approval unchanged |

## 9. Audio and 4K delivery

Use separate dialogue, atmosphere, music and effects tracks when source material permits. Select either native clip dialogue or narration for each beat to prevent doubled speech. Keep continuous ambience through angle changes. Warn before a silent export. Verify speech timing and visible contact sounds within one frame at the chosen sync points.

Start with HD review. For approved 1080p footage compare a 2× video enhancement against a simple high-quality resize on the same cuts. Inspect line stability, lettering, hair, texture and motion. Never enhance across unrelated cuts. Reapply approved timing, composite text at final resolution and remux the original timed mix.

Use a resumable worker with per-shot cache keys, bounded concurrency, timeouts and progress checkpoints. The [current render endpoint](../src/app/api/timeline/render/route.ts) has a 300-second limit. A successful local encode does not justify making an entire UHD job depend on one request.

Verify by decoding the stored file. Check 2160 × 3840 vertical or 3840 × 2160 horizontal, 24 fps, expected frame count, audio duration, readability and final download access. Label enhanced output **4K Enhanced**. Reserve native claims for verified source resolution throughout. Keep HD available if UHD fails.

## 10. Implementation and release order

| Increment | Deliverable | Required proof before advancing |
|---|---|---|
| A • Offline contracts | Typed plan, reference assignment, state transitions, integer timing and cost preview | Valid pilot passes. Missing prop, illegal seal reset, contradictory rules, over-budget plan and unsupported input modes fail before any paid call |
| B • Saved projects | Migrations, access rules, ledger and fake provider | Two-user isolation, retry races, cancellation, stale approval and restart tests pass. Existing Reels remains unchanged |
| C • Review interface | Four steps, reference drawer, timeline and warnings | Desktop, mobile and keyboard walkthrough with fixtures. Refresh resumes the correct job |
| D • Live pilot | Five-shot HD sequence under an approved spending cap | Two reviewers inspect every cut. Zero unresolved identity, outfit, reveal or story errors. Record first-pass defects, retakes, elapsed time and charges |
| E • Minute and UHD | Same cast in a 60-second continuation, HD approval then enhancement | 1,440 decoded frames, readable reveal, reviewed transitions, audio sync and verified download. Compare with HD and record actual cost |
| F • Limited rollout | Internal flag, monitoring and rollback | Disable new work without losing existing jobs. Reconcile open reservations and preserve approved exports |

Compare the baseline and proposed workflow on the same script and references. Report first-pass defects per cut, accepted seconds per paid source minute, total retakes and cost per finished minute. Keep each result with its model settings. One good clip does not establish reliability across genres.

### Reproduce the current offline check

From the repository root, run the final command alone if both local MP4 files already exist. The first two commands regenerate and replace the local fixture exports.

```sh
node scripts/anime-pilot.mjs
node scripts/anime-pilot.mjs --minute
node --test scripts/test-anime-pilot.mjs
```

Local outputs live in `reports/anime/` alongside `Review.html`. These are untracked review assets. A fresh checkout must render the fixtures first. Run the standalone media test separately from the main suite. Before release, also run TypeScript, lint, the full project suite and an authenticated walkthrough. Record failures and remaining risks even when automated tests pass.

## Phase B implementation notes

The development route `/dev/anime` now includes a Saved pilot panel. The public site has no access to these operations. Use a signed-in beta account, an existing project owned by that account and a development database with [migration 0067](../src/infrastructure/supabase/migrations/0067_anime_pilot.sql) applied. The pilot uses only simulated units. Each saved revision has its own allowance of 50 units. This is not an account balance or a live price.

1. Choose Find my projects, select a project and save the original plan. The server checks the plan against the pilot's approved breakdown and records a snapshot, including design descriptions and versions.
2. Reserve the cup shot twice from two tabs. Both tabs should load the same attempt and show 10 units held in total.
3. Start the simulation. Reload the saved pilot, check the result and approve it. The balance should read 10 used, 0 held and 40 available. Reloading the page does not submit a job.
4. Reserve another shot, then cancel it before starting. The hold is released. A second take of an approved shot keeps the original selection until approval.
5. Save a new revision. Unsent work on the old one is cancelled. In-flight results remain attached to their original revision. The service can retrieve historical versions by revision number.

Run `node --test scripts/test-anime-projects.mjs` to exercise the migration in isolated PostgreSQL databases. These tests simulate the host projects table, auth roles and provider. They include a database close and reopen. They do not exercise hosted Supabase, a paid provider or separate concurrent database connections. Check real concurrent requests and role grants in staging before enabling public access. The simulator stores design descriptions and task identifiers only. Private media storage, verified output downloads and real quota settlement are separate integration work.

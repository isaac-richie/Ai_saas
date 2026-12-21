# Anime Studio: custom stories and reusable characters

## Current preview

The dashboard opens at `/dashboard/anime` for approved accounts. Development and preview builds enable it. Production requires explicit `NEXT_PUBLIC_ANIME_STUDIO=true` at build time. Apply migrations 0067 and 0068 in order to the test database before verifying saved projects and cast.

Choose 15, 30, 45 or 60 seconds in 9:16 or 16:9 at 24 fps. Each anime look has original preview artwork, drawing instructions, background guidance and movement cues. Existing five legacy looks still load. Preview illustrations are examples and do not become the characters in the generated film.

Approve the plan, then draw and review individual shots. Recurring cast use approved portraits and outfit art or an approved first appearance. A changed first appearance requires checking affected shots again. Review the clips before export. Exact messages are timed captions. Native sound depends on the video model. HD and 4K upscale are available. The longest formats may exceed available beta units or render time.

Story drafts and take progress are browser-local. Signed references may expire. The provider workflow still needs live visual review, billing checks, and an end-to-end test of the longest export. The original pilot remains a separate sample. Visio can navigate here. Spoken shot editing and unattended generation are outside this preview.

## Original implementation plan

The following milestones describe the initial design. The current preview extends the original duration, style and resolution targets.

## Goal

A creator types an idea, picks saved characters and a look, sees the full shot plan and its price, then makes a 15-second vertical film. Changing one shot never loses the others.

## What exists and what is missing

| Area | Today | Needed |
|---|---|---|
| Story checks | `reviewAnime` accepts any plan and rules | Nothing writes a custom plan. The only rules are hand-written for Platform Seven |
| Saved plan | `anime_revisions`, `anime_takes` (migration 0067) | Accepts only simulated work. `animeDraft` rejects any other story |
| Edits | A new revision starts with no takes | Carry approved takes forward when their shot is unchanged. **Must be fixed before real spending** |
| Characters | `elements` holds one editable image per project. Visio's `creative_memory` holds a name and written look | A library that belongs to the creator, works in every project and keeps old versions |
| Director | `directReel` returns cast and shots, with validation and one retry | An anime version that also returns story changes |
| Stills and clips | Quick Image accepts 8 references. Kling and Seedance accept first and last frames | Connect them to anime takes without a second billing layer |
| Allowance | Beta default is 8 units, 1 per clip of up to 10 s. Clips sharing a batch key count once toward the daily limit | Reuse the batch key. Five shots leave three units for retakes at the default |
| Assembly | Reels mutes clip sound and is fixed at 1080 × 1920 | Fine for the first version. Separate sound mixing comes later |

## Stage 1: Your own story

Uses the text model only. No image or video generation.

1. **Input.** Idea or pasted script (up to 2,000 characters), look, and cast written in words. Fixed at 15 seconds, 9:16, 3 to 6 shots, up to 3 characters.
2. **Director.** New `src/core/services/anime/director.ts`, using the Reels pattern: injected model, strict schema, one retry with exact problems. It returns a compact breakdown: cast, places, props, and for each shot the action, camera, who and what is visible, dialogue, readable words, and any lasting change (for example, `letter: sealed → open`).
3. **Compiler.** New `compile.ts`, plain code with no AI. It creates IDs, frame timing, references, rules, and before and after states, then runs `reviewAnime`. The model never sets prices, limits or asset ownership.
4. **Real checks.** A compiler that derives both the plan and its rules would always agree with itself. So first compare each shot's stated starting condition with the state left by earlier shots, and check that a character knows something only after a reveal. Problems are shown in plain words with one suggested fix.
5. **Screens.** Generalise `AnimeWorkspace` to any number of shots. Platform Seven becomes the sample story. The creator approves the breakdown; later edits create a new revision.

**Done when:** 12 varied test ideas each give a valid plan or a clear reason. Planted mistakes (a broken cup whole again, knowledge before a reveal, an unknown character, a real person, instructions hidden in a script) are caught. Platform Seven still passes. Desktop, phone and reload checked.

## Stage 2: Characters you keep

Character art uses image generations, so the count is shown and approved first. Uploading their own art uses none.

1. **Migration 0068.** `anime_characters` (owner, name, archived) and `anime_character_versions` (written look, face image, full-body image, outfit, approved date). Versions never change once approved. Owner-only access, private storage, server-only writes. Places and props use the same shape with a `kind`.
2. **Create.** Describe or upload, generate a face, then make a full-body view from that face. Approve or change with a note, reusing the Reels revision prompt.
3. **Use.** Pick from "My cast" in any project. Films pin a version, so changing Maya's coat never alters an old film. Before switching versions, list the shots it affects.
4. **Import.** Offer Visio's remembered cast as written drafts. Do not turn them into characters without the creator.
5. **Rules.** Original characters only. Keep the real-person check, and ask the creator to confirm they may use uploaded art.

**Done when:** two accounts cannot see each other's cast, one character appears in two projects, old versions survive an edit, and deleting is blocked or explained when a film uses the character.

## Stage 3: Our own looks

Five original looks to start: **Ink & Rain** (moody night drama), **Sunday Sky** (soft, warm everyday), **Neon Static** (city sci-fi), **Paper Festival** (bright folk-tale comedy) and **Iron Bloom** (bold action). Each fixes line, shading, colour, background and motion. No studio, artist or series names.

The look is stored in the revision and applied to character art as well as shots, so changing it warns that art must be remade. Preview images must be made by us and need credit approval.

**Done when:** the same story and character are recognisable in all five looks. This needs a small approved image test.

## Stage 4: Real shots with a price

1. Fix revision carry-over first: match a shot by the fingerprint of everything that affects its picture (references, look, action, model, length).
2. Extend the job database to accept a real provider. One owner per charge: reserve through the existing allowance, attach the provider task, settle once. Keep "Checking submission" for unknown outcomes. Fix the known Quick Image case where a charge is kept when its task cannot be linked.
3. Two approvals, each with a maximum: stills, then movement. Movement cannot start until the stills are approved.
4. Render readable words as exact lettering, not AI-generated text.
5. Compare Kling and Seedance on the same two approved stills before choosing a default.
6. Assemble into the existing Editor timeline, with captions and voiceover.

**Done when:** the pipeline document's Phase D checks pass on one custom story: two people review every cut, with no unresolved identity, outfit or story mistakes, and actual cost recorded.

## Stage 5: Visio as director

Add the Anime Studio as a Visio place. Support: open it, start a story, use a saved character, choose a look, change or lengthen a shot, read out problems, and state the price. Visio reuses `visio_budgets` for a hard limit and always stops at "Shall I go?" before spending. Fix "make the letter shot longer", which currently starts a quick video.

**Done when:** a spoken idea reaches a priced plan without touching the page, and no spoken phrase can spend without a clear yes.

## Release

- Hidden behind an internal flag through stage 4, then beta members. Keep `/dev/anime` for tests.
- Stage 1 starts from the PR #90 code, on its own branch. One pull request per stage.
- Migration 0067, then 0068, are applied to a development database before any live one.
- Not in this plan: 30 to 60 second films, 4K, lip-sync, episodes, public pages and sharing.

## Main risks

| Risk | Answer |
|---|---|
| Faces drift between shots | Same approved face and full-body art on every still; animate from the approved still |
| The Director invents weak rules | Show rules in plain words for approval; test with planted mistakes |
| Beta allowance runs out mid-film | Show units needed and units left first; block a film that cannot finish; keep completed shots |
| Creators find four steps slow | One "Plan it" button does the work; rules and references stay in a drawer |

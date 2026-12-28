// Saved characters: privacy, permanent versions, pictures, and using them in stories.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { loadTs } from './load-ts.mjs';
const C = await loadTs('core/services/anime/characters.ts');
const { sampleStory, platformSevenDraft } = await loadTs('core/services/anime/sample-story.ts');
const { checkStory, storySchema } = await loadTs('core/services/anime/story.ts');
const { compileStory, storyKey } = await loadTs('core/services/anime/compile.ts');
const { directStory } = await loadTs('core/services/anime/director.ts');
const { reviewAnime } = await loadTs('core/services/anime/preflight.ts');
const { animeProject } = await loadTs('core/services/anime/projects.ts');
const L = await loadTs('core/services/anime/looks.ts');
const file = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');
const sql = (n) => file('infrastructure/supabase/migrations/' + n);

const db = new PGlite();
const owner = randomUUID(), other = randomUUID();
const text = { name: 'Maya', look: 'Adult courier, short black bob, green eyes, teal coat.', style: 'Ink lines' };
const cmd = async (command, user = owner) =>
  (await db.query('select anime_character_command($1,$2) as r', [user, JSON.stringify(command)])).rows[0].r;
const get = async (id, user = owner) => (await cmd({ op: 'list' }, user)).find((c) => c.id === id);
const path = (id, name, user = owner) => `${user}/${id}/${name}.png`;
async function made(name = 'Maya') {
  const { character, version } = await cmd({ op: 'create', ...text, name });
  const ids = { character, version };
  await cmd({ op: 'art', ...ids, view: 'face', path: path(character, 'face1'), uploaded: false });
  await cmd({ op: 'art', ...ids, view: 'body', path: path(character, 'body1'), uploaded: false });
  await cmd({ op: 'approve', ...ids });
  return ids;
}
before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid')::uuid $$;
    create table projects(id uuid primary key, user_id uuid not null);
    grant usage on schema auth to authenticated; grant select on projects to authenticated;`);
  await db.exec(sql('0067_anime_pilot.sql'));
  await db.exec(sql('0068_anime_characters.sql'));
  await db.exec(sql('0068_anime_characters.sql'));
  await db.exec(sql('0071_my_voices.sql'));
  await db.exec(sql('0072_anime_cast_details.sql'));
  await db.exec(sql('0072_anime_cast_details.sql'));
  await db.query('insert into auth.users values ($1),($2)', [owner, other]);
});
after(() => db.close());

describe('privacy', () => {
  it('strangers see nothing and can change nothing', async () => {
    const ids = await made();
    assert.equal(await get(ids.character, other), undefined);
    for (const command of [
      { op: 'draft', character: ids.character }, { op: 'delete', character: ids.character },
      { op: 'archive', character: ids.character, archived: true }, { op: 'edit', ...ids, ...text }, { op: 'approve', ...ids },
    ])
      await assert.rejects(cmd(command, other), /Character unavailable/);
    await db.exec('set role authenticated');
    try {
      for (const [user, seen] of [[owner, true], [other, false]]) {
        await db.exec(`set test.uid='${user}'`);
        for (const table of ['anime_characters', 'anime_character_versions'])
          assert.equal((await db.query(`select 1 from ${table}`)).rows.length > 0, seen, table);
      }
      await db.exec(`set test.uid='${owner}'`);
      await assert.rejects(db.query('update anime_characters set archived=true'), /permission denied/);
      await assert.rejects(db.query('insert into anime_characters(user_id) values ($1)', [owner]), /permission denied/);
      await assert.rejects(cmd({ op: 'list' }), /permission denied/);
    } finally {
      await db.exec('reset role');
    }
  });
  it('pictures live in a private bucket with no way in for the browser', async () => {
    assert.equal((await db.query("select public from storage.buckets where id='anime-characters'")).rows[0].public, false);
    assert.doesNotMatch(sql('0068_anime_characters.sql'), /on storage\.objects/);
  });
  it('a picture path from another person or character is refused', async () => {
    const { character, version } = await cmd({ op: 'create', ...text });
    for (const bad of [path(character, 'x', other), path(randomUUID(), 'x'), '', '../x'])
      await assert.rejects(cmd({ op: 'art', character, version, view: 'face', path: bad }), /Wrong picture/);
  });
});

describe('versions', () => {
  it('needs both pictures, face first, and a new face clears the old body', async () => {
    const { character, version } = await cmd({ op: 'create', ...text });
    const ids = { character, version };
    await assert.rejects(cmd({ op: 'art', ...ids, view: 'body', path: path(character, 'b') }), /Face first/);
    await cmd({ op: 'art', ...ids, view: 'face', path: path(character, 'f') });
    await assert.rejects(cmd({ op: 'approve', ...ids }), /Pictures missing/);
    await cmd({ op: 'art', ...ids, view: 'body', path: path(character, 'b') });
    await cmd({ op: 'art', ...ids, view: 'face', path: path(character, 'f') });
    assert.ok((await get(character)).versions[0].body_path, 'the same face arriving twice changes nothing');
    await cmd({ op: 'art', ...ids, view: 'face', path: path(character, 'f2'), uploaded: true });
    const v = (await get(character)).versions[0];
    assert.equal(v.body_path, null);
    assert.ok(v.rights_at);
  });
  it('an approved version can never change, even for the server', async () => {
    const ids = await made();
    await assert.rejects(cmd({ op: 'edit', ...ids, ...text, name: 'Mia' }), /Draft changed/);
    await assert.rejects(db.query('update anime_character_versions set look=$1 where id=$2', ['x'.repeat(20), ids.version]), /permanent/);
  });
  it('a new version starts from the last, and the old one survives its approval', async () => {
    const ids = await made();
    const a = await cmd({ op: 'draft', character: ids.character });
    const b = await cmd({ op: 'draft', character: ids.character });
    assert.equal(a.version, b.version, 'two tabs share one draft');
    await cmd({ op: 'edit', ...a, ...text, look: 'Adult courier, now in a long red coat.' });
    await cmd({ op: 'approve', ...a });
    const { versions } = await get(ids.character);
    assert.deepEqual(versions.map((v) => v.number), [1, 2]);
    assert.equal(versions[0].look, text.look);
    assert.match(versions[1].look, /red coat/);
  });
  it('discarding a draft keeps pictures the approved version still uses', async () => {
    const ids = await made();
    const d = await cmd({ op: 'draft', character: ids.character });
    await cmd({ op: 'art', ...d, view: 'body', path: path(ids.character, 'body2') });
    const { paths } = await cmd({ op: 'discard', ...d });
    assert.deepEqual(paths, [path(ids.character, 'body2')]);
    await assert.rejects(cmd({ op: 'art', ...d, view: 'body', path: path(ids.character, 'late') }), /Draft changed/);
    const only = await cmd({ op: 'create', ...text });
    await assert.rejects(cmd({ op: 'discard', ...only }), /Delete the character/);
  });
  it('stops at 50 characters', async () => {
    const user = randomUUID();
    await db.query('insert into auth.users values ($1)', [user]);
    for (let i = 0; i < 50; i++) await cmd({ op: 'create', ...text }, user);
    await assert.rejects(cmd({ op: 'create', ...text }, user), /limit reached/);
  });
});

describe('role, voice, third picture and renaming', () => {
  const list = async () => cmd({ op: 'list' });
  it('keeps a role, and tells the Director about it', async () => {
    const { character } = await cmd({ op: 'create', ...text, name: 'Kit', role: 'Main hero' });
    assert.equal((await get(character)).role, 'Main hero');
    await cmd({ op: 'role', character, role: '' });
    assert.equal((await get(character)).role, '');
    await assert.rejects(cmd({ op: 'role', character, role: 'x'.repeat(41) }));
    await assert.rejects(cmd({ op: 'role', character, role: 'Rival' }, other), /unavailable/);
    let sent;
    const who = { character: randomUUID(), version: randomUUID(), number: 1, name: 'Maya', look: text.look, style: '', role: 'Rival' };
    await directStory(async (_, input) => ((sent = input), structuredClone(platformSevenDraft)), { idea: 'Maya finds a letter', saved: [who] });
    assert.equal(JSON.parse(sent.split('\n\nYour previous')[0]).saved_cast[0].role, 'Rival');
  });
  it('links a ready voice or their own, never someone else’s, and forgets a deleted one', async () => {
    const { character } = await cmd({ op: 'create', ...text, name: 'Vox' });
    const voice = async (user, ready = 'p') => {
      const id = randomUUID();
      await db.query('insert into user_voices(id,user_id,name,description,offered_id,provider_voice_id) values ($1,$2,$3,$4,$5,$6)', [id, user, 'V', 'A warm and gentle storyteller', randomUUID(), ready]);
      return id;
    };
    const own = await voice(owner), theirs = await voice(other), half = await voice(owner, null);
    const now = async () => C.characterView(await list(), new Map()).find((c) => c.id === character).voice;
    assert.equal(await now(), null);
    await cmd({ op: 'voice', character, voice: 'kevin' });
    assert.equal(await now(), 'kevin');
    for (const bad of [theirs, half, randomUUID()]) await assert.rejects(cmd({ op: 'voice', character, voice: bad }), /Voice unavailable/);
    assert.equal(await now(), 'kevin');
    await cmd({ op: 'voice', character, voice: own });
    assert.equal(await now(), own);
    await db.query('delete from user_voices where id=$1', [own]);
    assert.equal(await now(), null, 'the character stays, without a voice');
    await cmd({ op: 'voice', character, voice: 'luana' });
    await cmd({ op: 'voice', character, voice: null });
    assert.equal(await now(), null);
  });
  it('a third picture follows the face, survives new versions, and leaves cleanly', async () => {
    const { character, version } = await cmd({ op: 'create', ...text, name: 'Tri' });
    const ids = { character, version };
    const art = (at, view, name) => cmd({ op: 'art', ...at, view, path: path(character, name), uploaded: true });
    await assert.rejects(art(ids, 'extra', 'x'), /Face first/);
    await art(ids, 'face', 'one'); await art(ids, 'body', 'one'); await art(ids, 'extra', 'x');
    await cmd({ op: 'approve', ...ids });
    const d = await cmd({ op: 'draft', character });
    assert.equal((await get(character)).versions[1].extra_path, path(character, 'x'));
    assert.deepEqual((await cmd({ op: 'drop-extra', ...d })).paths, [], 'the approved version still uses it');
    await art(d, 'extra', 'y');
    assert.deepEqual((await cmd({ op: 'drop-extra', ...d })).paths, [path(character, 'y')]);
    await art(d, 'extra', 'one');
    assert.deepEqual((await cmd({ op: 'drop-extra', ...d })).paths, [], 'it is also the face');
    await art(d, 'extra', 'z'); await art(d, 'face', 'two');
    const v = (await get(character)).versions[1];
    assert.deepEqual([v.body_path, v.extra_path, v.extra_style], [null, null, null]);
    await assert.rejects(art({ character, version }, 'extra', 'q'), /Draft changed/);
    assert.deepEqual([...(await cmd({ op: 'delete', character })).paths].sort(), ['one', 'two', 'x'].map((n) => path(character, n)));
  });
  it('renaming makes a new approved version and leaves older films alone', async () => {
    const ids = await made('Old');
    const before = C.everyVersion(await list()).find((v) => v.version === ids.version);
    const film = C.castSaved(sampleStory(), 'c_maya', before);
    await cmd({ op: 'rename', character: ids.character, name: 'New' });
    const { versions } = await get(ids.character);
    assert.deepEqual(versions.map((v) => [v.number, v.name, Boolean(v.approved_at)]), [[1, 'Old', true], [2, 'New', true]]);
    assert.equal(versions[1].face_path, versions[0].face_path);
    assert.equal(C.pinProblem(film, C.everyVersion(await list())), null);
    await cmd({ op: 'rename', character: ids.character, name: 'New' });
    assert.equal((await get(ids.character)).versions.length, 2, 'the same name changes nothing');
    await assert.rejects(cmd({ op: 'rename', character: ids.character, name: 'X' }, other), /unavailable/);
    const unfinished = await cmd({ op: 'create', ...text, name: 'Raw' });
    await assert.rejects(cmd({ op: 'rename', character: unfinished.character, name: 'Done' }), /Draft changed/);
  });
  it('renaming never approves or loses an open draft', async () => {
    const ids = await made('Ann');
    const d = await cmd({ op: 'draft', character: ids.character });
    await cmd({ op: 'edit', ...d, ...text, name: 'Ann', look: 'Adult courier with a new green cape.' });
    await cmd({ op: 'rename', character: ids.character, name: 'Bea' });
    const { versions } = await get(ids.character);
    assert.deepEqual(versions.map((v) => [v.number, v.name, Boolean(v.approved_at)]), [[1, 'Ann', true], [2, 'Bea', true], [3, 'Bea', false]]);
    assert.match(versions[2].look, /green cape/);
    assert.equal(versions[2].id, d.version);
    await cmd({ op: 'approve', ...d });
  });
  it('rows from before the update still open', () => {
    const v = { id: randomUUID(), number: 1, name: 'A', look: text.look, style: '', face_path: 'f', body_path: 'b', face_style: '', body_style: '', approved_at: 'x' };
    const [c] = C.characterView([{ id: randomUUID(), archived: false, versions: [v] }], new Map([['f', 'F']]));
    assert.deepEqual([c.role, c.voice, c.versions[0].extra, c.versions[0].face], ['', null, null, 'F']);
    assert.equal(C.styleProblem(v), null);
  });
  it('a film can hold five characters, and a crowded shot is explained', () => {
    const s = sampleStory();
    for (let i = s.cast.length; i < 5; i++) s.cast.push({ id: 'c_x' + i, name: 'Extra ' + i, look: 'Another traveller in grey.' });
    s.shots[0].cast = s.cast.map((c) => c.id);
    assert.ok(storySchema.safeParse(s).success);
    assert.deepEqual(checkStory(s), []);
    const c = compileStory(s);
    assert.equal(reviewAnime(c.plan, c.policy).ready, true);
    for (let i = s.props.length; i < 4; i++) s.props.push({ id: 'p_x' + i, name: 'Thing ' + i, look: 'A small round thing.' });
    s.shots[0].props = s.props.map((p) => p.id);
    assert.match(checkStory(s).map((i) => i.message).join(), /Shot 1 shows too much at once\. Take out 2/);
    s.cast.push({ id: 'c_six', name: 'Six', look: 'One too many people.' });
    assert.equal(storySchema.safeParse(s).success, false);
  });
});

describe('deleting', () => {
  it('is blocked while a saved film uses them, and lists every picture otherwise', async () => {
    const ids = await made();
    const saved = C.everyVersion(await cmd({ op: 'list' })).find((v) => v.version === ids.version);
    const project = randomUUID();
    await db.query('insert into projects values ($1,$2)', [project, owner]);
    const store = animeProject(async (c) => (await db.query('select anime_pilot_command($1,$2,$3) as r', [owner, project, JSON.stringify(c)])).rows[0].r);
    const story = C.castSaved(sampleStory(), 'c_maya', saved);
    const c = compileStory(story);
    await store.save(0, c.plan, c.policy, c.designs, story);
    assert.deepEqual(await cmd({ op: 'delete', character: ids.character }), { films: 1 });
    assert.ok(await get(ids.character));
    await cmd({ op: 'archive', character: ids.character, archived: true });
    assert.equal((await get(ids.character)).archived, true);
    assert.equal(C.pinProblem(story, C.everyVersion(await cmd({ op: 'list' }))), null, 'hidden characters still work in films');
    await db.query('delete from projects where id=$1', [project]);
    const gone = await cmd({ op: 'delete', character: ids.character });
    assert.deepEqual([...gone.paths].sort(), [path(ids.character, 'body1'), path(ids.character, 'face1')]);
    assert.equal(await get(ids.character), undefined);
  });
});

describe('in stories', () => {
  const saved = { style: '', character: randomUUID(), version: randomUUID(), number: 1, name: 'Ade', look: 'Adult cyclist with silver braids and an orange rain jacket.' };
  it('takes over a role everywhere it is named, and still passes', () => {
    const story = C.castSaved(sampleStory(), 'c_maya', saved);
    assert.equal(storySchema.safeParse(story).success, true);
    assert.deepEqual(checkStory(story), []);
    const c = compileStory(story);
    assert.equal(reviewAnime(c.plan, c.policy).ready, true);
    assert.match(story.shots[0].action, /^Ade lifts/);
    assert.equal(story.facts[1].name, 'what Ade knows');
    assert.doesNotMatch(JSON.stringify(story.shots.map((s) => s.action)), /Maya/);
    assert.deepEqual(C.shotsWith(story, 'c_maya'), [1, 2, 3, 4, 5]);
  });
  it('renames whole words only, and copes with symbols in names', () => {
    const s = sampleStory();
    s.shots[0].action = 'Maya’s cat Mayanne sits by Maya.';
    assert.equal(C.castSaved(s, 'c_maya', { ...saved, name: 'A$& (B)' }).shots[0].action, 'A$& (B)’s cat Mayanne sits by A$& (B).');
    s.cast[0].name = '';
    assert.equal(typeof C.castSaved(s, 'c_maya', saved), 'object');
  });
  it('one saved character can’t play two roles', () => {
    const s = C.castSaved(sampleStory(), 'c_maya', saved);
    s.cast.push({ id: 'c_two', name: 'Ren', look: 'Tall conductor in a navy uniform.' });
    assert.match(C.castSaved(s, 'c_two', saved), /already in this story/);
    s.cast[1].pin = { ...s.cast[0].pin };
    assert.equal(storySchema.safeParse(s).success, false);
  });
  it('a new version changes the design even when the words don’t, and asks for approval again', () => {
    const a = C.castSaved(sampleStory(), 'c_maya', saved), b = C.castSaved(a, 'c_maya', { ...saved, version: randomUUID(), number: 2 });
    const v = (s) => compileStory(s).plan.shots[0].references[0].version;
    assert.notEqual(v(a), v(b));
    assert.notEqual(storyKey(a), storyKey(b));
    assert.equal(C.unpin(b, 'c_maya').cast[0].pin, undefined);
  });
  it('the server refuses a pinned character that is altered, missing or someone else’s', () => {
    const story = C.castSaved(sampleStory(), 'c_maya', saved);
    assert.equal(C.pinProblem(story, [saved]), null);
    assert.match(C.pinProblem(story, []), /no longer in your cast/);
    story.cast[0].look += ' And a crown.';
    assert.match(C.pinProblem(story, [saved]), /doesn’t match/);
  });
  it('the Director must use chosen characters, with the saved look winning', async () => {
    const calls = [];
    const d = structuredClone(platformSevenDraft);
    const maya = { ...saved, name: 'Maya' };
    const model = async (_, input) => (calls.push(input), d);
    const good = await directStory(model, { idea: 'Maya finds a letter', saved: [maya] });
    assert.equal(good.attempts, 1);
    assert.equal(good.story.cast[0].look, saved.look);
    assert.equal(good.story.cast[0].pin.version, saved.version);
    assert.deepEqual(JSON.parse(calls[0]).saved_cast, [{ name: 'Maya', look: saved.look }]);
    const bad = await directStory(model, { idea: 'Maya finds a letter', saved: [saved] });
    assert.equal(bad.attempts, 2);
    assert.match(calls[2], /Ade was chosen for this film/);
    assert.match(bad.story.notes.join(), /Ade was chosen/);
  });
});

describe('looks', () => {
  const [ink, sun] = L.LOOKS;
  it('there are eight, each original, complete and short enough to store', () => {
    assert.deepEqual(L.LOOKS.map((l) => l.name), ['Shōnen Action','Seinen Drama','Shōjo Romance','Dark Fantasy','Cyberpunk','Slice of Life','Isekai','Retro 90s']);
    for (const l of L.LOOKS) {
      assert.ok(l.text.length <= 150 && l.text.startsWith(l.name + ':'));
      assert.equal(C.characterProblem({ ...text, look: Object.values(l).join('. ').slice(0, 2000), style: l.text }), null);
      assert.equal(L.lookOf('  ' + l.text.toUpperCase() + ' ')?.id, l.id);
      assert.doesNotMatch(Object.values(l).join(' '), /style of|inspired by/i);
    }
    assert.equal(new Set(L.LOOKS.flatMap((l) => [l.line, l.shading, l.colour, l.background, l.motion])).size, 40);
  });
  it('hidden radio buttons stay inside their cards, or the page gets wider than a phone', () => {
    assert.match(file('app/dev/anime/LookPicker.tsx'), /<label[^>]*className="[^"]*\brelative\b/);
  });
  it('own words are their own look, however they are edited', () => {
    assert.equal(L.lookOf('soft pencil'), null);
    assert.equal(L.sameLook('soft pencil', 'soft pencils'), true);
    assert.equal(L.sameLook('', ink.text), false);
    assert.equal(L.sameLook(ink.text, sun.text), false);
  });
  it('the Director gets the full direction, and the chosen look is kept word for word', async () => {
    const calls = [];
    const model = async (_, input) => (calls.push(input), { ...structuredClone(platformSevenDraft), look: 'Something the model made up.' });
    const r = await directStory(model, { idea: 'Maya finds a letter', look: sun.text });
    assert.equal(r.story.look, sun.text);
    assert.deepEqual(JSON.parse(calls[0]).look, { style: sun.text, background: sun.background, motion: sun.motion });
    const own = await directStory(model, { idea: 'Maya finds a letter', look: 'crayon' });
    assert.equal(own.story.look, 'Something the model made up.');
    assert.equal(JSON.parse(calls[1]).look, 'crayon');
  });
  it('changing the look changes every design, asks for approval again and still passes', () => {
    for (const l of L.LOOKS) {
      const a = sampleStory(), b = { ...a, look: l.text };
      const v = (s) => compileStory(s).designs.map((d) => d.version);
      assert.equal(v(a).filter((x) => v(b).includes(x)).length, 0);
      assert.notEqual(storyKey(a), storyKey(b));
      assert.deepEqual(checkStory(b), []);
      const c = compileStory(b);
      assert.equal(reviewAnime(c.plan, c.policy).ready, true);
      assert.ok(c.designs.every((d) => d.description.length <= 500));
    }
  });
  it('pictures remember the look they were drawn in, across versions', async () => {
    const { character, version } = await cmd({ op: 'create', ...text, style: ink.text });
    const ids = { character, version };
    await cmd({ op: 'art', ...ids, view: 'face', path: path(character, 'f') });
    await cmd({ op: 'art', ...ids, view: 'body', path: path(character, 'b') });
    assert.equal(C.styleProblem((await get(character)).versions[0]), null);
    await cmd({ op: 'approve', ...ids });
    const next = await cmd({ op: 'draft', character });
    await cmd({ op: 'edit', ...next, ...text, style: sun.text });
    let v = (await get(character)).versions[1];
    assert.equal(v.face_style, ink.text);
    assert.match(C.styleProblem(v), /drawn in Shōnen Action\. Draw them again in Seinen Drama/);
    await cmd({ op: 'art', ...next, view: 'face', path: path(character, 'f-sun') });
    v = (await get(character)).versions[1];
    assert.deepEqual([v.face_style, v.body_style, v.body_path], [sun.text, null, null]);
    await cmd({ op: 'art', ...next, view: 'body', path: path(character, 'b-sun') });
    assert.equal(C.styleProblem((await get(character)).versions[1]), null);
    assert.equal((await get(character)).versions[0].face_style, ink.text);
  });
  it('a new look is drawn from the old face, keeping the person and dropping the old drawing', () => {
    const p = C.artPrompt({ ...text, style: sun.text }, 'face', '', { current: true, face: false, restyle: true });
    assert.match(p, /Keep the same person/);
    assert.match(p, /Do not copy the old line work/);
    assert.ok(p.includes(sun.line) && !p.includes(ink.line));
    const s = file('core/actions/anime-characters.ts');
    assert.ok(s.indexOf('Redraw the face in the new style first') < s.indexOf('await startQuickImage('));
    assert.match(s, /styleProblem\(await draftRow/);
  });
});

describe('pictures and the server', () => {
  it('prompts match the references that are attached', () => {
    const face = C.artPrompt(text, 'face', '', { current: false, face: false });
    assert.match(face, /Head and shoulders/);
    assert.doesNotMatch(face, /reference image/);
    assert.match(C.artPrompt(text, 'body', '', { current: false, face: true }), /Match the reference image exactly/);
    const edit = C.artPrompt(text, 'body', 'add a scarf.', { current: true, face: true });
    assert.match(edit, /Change only this: add a scarf\. .*second reference image/);
  });
  it('famous characters are refused in words', () => {
    assert.match(C.characterProblem({ ...text, look: 'Looks exactly like Pikachu' }), /original/);
    assert.equal(C.characterProblem(text), null);
  });
  it('only finished, visible characters can be cast; older versions stay valid for films', async () => {
    const ids = await made('Zed');
    await cmd({ op: 'create', ...text, name: 'Unfinished' });
    const list = C.characterView(await cmd({ op: 'list' }), new Map());
    assert.ok(list.every((c) => !JSON.stringify(c).includes(owner)), 'storage paths never reach the browser');
    const names = C.savedCharacters(list).map((c) => c.name);
    assert.ok(names.includes('Zed') && !names.includes('Unfinished'));
    await cmd({ op: 'approve', ...(await cmd({ op: 'draft', character: ids.character })) });
    assert.equal(C.everyVersion(await cmd({ op: 'list' })).filter((v) => v.character === ids.character).length, 2);
  });
  it('every action checks access, and pictures are paid for only through the shared image action', () => {
    const s = file('core/actions/anime-characters.ts');
    assert.equal(s.match(/export async function/g).length, 5);
    assert.equal(s.match(/await gate\(\)/g).length, 3);
    assert.match(s, /startQuickImage\(/);
    assert.doesNotMatch(s, /reserveUsageQuota|ProviderFactory/);
    assert.ok(s.indexOf("'Face first'] }") < s.indexOf('await startQuickImage('));
  });
});

describe('tap-to-build', async () => {
  const P = await loadTs('core/services/anime/character-picks.ts');
  const groups = P.PICK_TABS.flatMap((t) => t.groups);
  const group = (id) => groups.find((g) => g.id === id);
  const pick = (id, name) => group(id).picks.find((p) => p.name === name);
  it('every phrase belongs to exactly one pick', () => {
    const all = groups.flatMap((g) => g.picks.map((p) => p.text));
    assert.equal(new Set(all).size, all.length);
    for (const t of all) assert.doesNotMatch(t, /,/);
  });
  it('swaps a pick, keeps typed words and can be undone', () => {
    const typed = 'Carries a brass key, green eyes, limps slightly.';
    assert.equal(P.picked(typed, group('iris')).name, 'Green');
    const blue = P.withPick(typed, group('iris'), pick('iris', 'Blue'));
    assert.equal(blue, 'blue eyes, Carries a brass key, limps slightly.');
    const both = P.withPick(blue, group('eyes'), pick('eyes', 'Round'));
    assert.match(both, /round eyes, blue eyes/);
    assert.equal(P.withPick(blue, group('iris'), null), 'Carries a brass key, limps slightly.');
  });
  it('never goes past the limit or drops words to fit', () => {
    const long = 'x'.repeat(295);
    assert.equal(P.withPick(long, group('age'), pick('age', 'Adult')), null);
    assert.equal(P.surprise(long), long);
    const longest = groups.reduce((l, g) => P.withPick(l, g, g.picks.reduce((a, b) => (a.text.length >= b.text.length ? a : b))), '');
    assert.ok(longest.length < 260, String(longest.length));
  });
  it('every pick and every surprise is a character we accept', () => {
    for (const g of groups) for (const p of g.picks) {
      const look = P.withPick('Quiet courier with a lantern', g, p);
      assert.equal(C.characterProblem({ name: 'Maya', look, style: '' }), null, look);
    }
    for (let i = 0; i < 300; i++) {
      const look = P.surprise('');
      assert.ok(C.characterText.safeParse({ name: 'Maya', look }).success, look);
      assert.match(look, /adult/);
      assert.doesNotMatch(look, /shaved/);
      assert.doesNotMatch(look, /(shoulder|waist)-length hair, (afro|spiky)/);
      assert.doesNotMatch(look, /short hair, (braided|tied)|chin-length hair, tied/);
      for (const g of groups) assert.ok(P.picked(look, g), g.id);
      assert.equal(C.characterProblem({ name: 'Maya', look, style: '' }), null, look);
    }
  });
});

it('@ tags in an anime idea name saved characters', async () => {
  const T = await loadTs('core/services/anime/tags.ts');
  assert.equal(T.retag('@mika meets @Mikasa and a@Mika.com, @Mika!', 'Mika', 'Old Ren'), '@OldRen meets @Mikasa and a@Mika.com, @OldRen!');
  assert.equal(T.retag('@雪 runs', '雪', 'Yu$&ki'), '@Yuki runs');
  const c = (name, n) => ({ character: 'c' + n, version: 'v' + n, number: 1, name, look: 'Silver hair and a red scarf', style: '' });
  const mika = c('Mika', 1), ren = c('Old Ren', 2), yuki = c('雪', 3), all = [mika, ren, yuki];
  assert.equal(T.tagOf('Old Ren'), '@OldRen');
  assert.equal(T.tagOf('!!'), null);
  let r = T.readTags('@mika’s cat bites @OldRen, then @雪 laughs.', [mika, ren, yuki], all);
  assert.deepEqual([r.text, r.problem, r.used.map((u) => u.name)], ['Mika’s cat bites Old Ren, then 雪 laughs.', null, ['Mika', 'Old Ren', '雪']]);
  r = T.readTags('Image 2 chases @Image1 past image 9', [ren, mika], all);
  assert.equal(r.text, 'Mika chases Old Ren past image 9');
  assert.match(T.readTags('@Image4 runs', [mika], all).problem, /@Image4 doesn’t match/);
  assert.match(T.readTags('@Kai runs', [], all).problem, /@Kai/);
  assert.equal(T.readTags('write to a@Kai.com', [], all).problem, null, 'an email address is not a tag');
  assert.deepEqual(T.readTags('@OldRen naps', [], all).used, [ren], 'a tag can name anyone in the cast');
  const twin = c('old ren', 4);
  assert.match(T.readTags('@OldRen naps', [], [...all, twin]).problem, /Two of your characters/);
  assert.deepEqual(T.readTags('@OldRen naps', [twin], [...all, twin]).used, [twin], 'the chosen one wins');
  assert.equal(T.readTags('@A runs', [c('A', 5)], [c('A', 5)]).text, 'A runs');
  assert.equal(T.readTags('@Cash runs', [c('$& Cash', 6)], [c('$& Cash', 6)]).text, '$& Cash runs', 'names are never read as patterns');
  assert.deepEqual(T.unnamed('mika waits alone', [mika, ren], all), [ren]);
  assert.equal(T.nextName(['Character 1', 'character2']), 'Character 3');
  for (const d of ['', 'tall', 'Short silver hair, red scarf.']) assert.ok(T.lookFromPicture(d).length >= 10);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';
import { zodTextFormat } from 'openai/helpers/zod';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const D = await loadTs('core/services/visio/director.ts');
const plan = {
  reply: 'Try dusk or dawn?',
  brief: 'Make a film at dusk',
  decisions: 'No narration',
  avoid: 'Daylight',
  open: 'Location',
};
test('project recall preserves decisions and rejections beyond eight turns without mixing new projects', () => {
  let p = null;
  for (let i = 0; i < 12; i++) p = D.appendTurn(p, 'Turn ' + i, plan, 'model');
  const restored = D.discussion.parse(JSON.parse(JSON.stringify(p)));
  const context = JSON.parse(D.creativeInput(restored, 'Paris'));
  assert.equal(context.recent.length, 8);
  assert.equal(context.recent[0].said, 'Turn 4');
  assert.equal(context.project.avoid, 'Daylight');
  assert.equal(context.project.decisions, 'No narration');
  assert.equal(restored.turns.length, 12);
  assert.equal(JSON.parse(D.creativeInput(null, 'Paris')).project, null);
});
test('creative replies fit voice and handoff limits and exclude executable actions', () => {
  assert.ok(D.direction.safeParse({...plan, review:null}).success);
  assert.ok(zodTextFormat(D.direction, 'director').strict);
  for (const extra of [
    { reply: 'b'.repeat(401) },
    { brief: 'b'.repeat(501) },
    { command: 'export' },
  ])
    assert.equal(D.direction.safeParse({ ...plan, review:null, ...extra }).success, false);
});
const source = readFileSync('src/core/actions/visio-director.ts', 'utf8');
function fixture() {
  let uid = 'alice',
    row = null;
  const calls = [];
  class Client {
    models = { retrieve: async (name) => calls.push(name) };
    responses = {
      parse: async (options) => {
        calls.push(options);
        return { output_parsed: plan };
      },
    };
  }
  const db = {
    auth: { getUser: async () => ({ data: { user: uid ? { id: uid } : null } }) },
    from: () => {
      let changes,
        del = false,
        filters = [];
      const q = {
        select: () => q,
        eq: (k, v) => {
          filters.push([k, v]);
          return q;
        },
        limit: async () => ({}),
        insert: (v) => {
          row = { id: '1a2b3c4d-1234-4123-a123-123456789abc', revision: 1, ...v };
          return q;
        },
        update: (v) => {
          changes = v;
          return q;
        },
        delete: () => {
          del = true;
          return q;
        },
        maybeSingle: async () => {
          if (!row || !filters.every(([k, v]) => row[k] === v)) return { data: null };
          row = { ...row, ...changes };
          const data = row;
          if (del) row = null;
          return { data };
        },
      };
      return q;
    },
  };
  const mocks = {
    openai: { default: Client },
    '@/infrastructure/supabase/server': { createClient: async () => db },
    '@/core/services/beta-access': { hasBetaAccess: async () => true },
    '@/core/utils/security/rate-limit': { checkRateLimit: () => ({ allowed: true }) },
    '@/core/config/production-model-routing': {
      resolveProductionModel: () => ({ model: 'standard' }),
    },
    '@/core/services/visio/director': D,
  };
  const exp = {};
  new Function(
    'exports',
    'require',
    'process',
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
  )(exp, (k) => mocks[k] ?? require(k), { env: { OPENAI_API_KEY: 'mock' } });
  return {
    call: exp.directVisio,
    calls,
    user: (id) => {
      uid = id;
    },
  };
}
test('access check uses the exact Astra id without inference', async () => {
  const f = fixture();
  await f.call({ op: 'check' });
  assert.deepEqual(f.calls, ['gpt-6.3-astra']);
});
test('resume, opt-in premium, cross-user isolation, stale write and deletion', async () => {
  const f = fixture();
  const first = { op: 'talk', said: 'Paris', premium: false, id: null, revision: 0 };
  const { project } = await f.call(first);
  assert.equal(f.calls[0].model, 'standard');
  assert.equal(f.calls[0].store, false);
  const id = project.id;
  const next = { ...first, id, revision: 1, premium: true, said: 'Dusk' };
  f.user('bob');
  for (const request of [next, { op: 'read', id }, { op: 'delete', id, revision: 1 }])
    assert.ok((await f.call(request)).error);
  f.user('alice');
  assert.equal((await f.call(next)).project.revision, 2);
  assert.equal(f.calls[1].model, D.ASTRA);
  assert.ok((await f.call(next)).error);
  assert.equal((await f.call({ op: 'read', id })).project.data.turns.length, 2);
  assert.ok((await f.call({ op: 'delete', id, revision: 2 })).message);
  assert.ok((await f.call({ op: 'read', id })).error);
  f.user(null);
  assert.ok((await f.call(first)).error);
  assert.equal(f.calls.length, 2);
});

test('director preferences survive refresh, switch independently and stay per account', async (t) => {
  const { directorPreferences } = await loadTs('interface/components/visio/preferences.ts');
  const store = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
  } });
  const id = crypto.randomUUID();
  const alice = () => directorPreferences('alice');
  alice().save({ id, discuss: true });
  alice().save({ premium: true });
  assert.deepEqual(alice().read(), { id, discuss: true, premium: true });
  const empty = { id: null, discuss: false, premium: false };
  assert.deepEqual(directorPreferences('bob').read(), empty);
  const other = crypto.randomUUID();
  alice().save({ id: other });
  alice().save({ discuss: false });
  assert.deepEqual(alice().read(), { id: other, discuss: false, premium: true });
  alice().save({ id: null });
  assert.equal(alice().read().id, null);
  alice().save({ premium: false });
  assert.deepEqual(alice().read(), empty);
  store.set([...store.keys()][0], 'broken');
  assert.deepEqual(alice().read(), empty);
  delete globalThis.localStorage;
  alice().save({ premium: true });
  assert.deepEqual(alice().read(), empty);
});

test('director notes persist beside the brief and older projects still load', () => {
  const review = {
    keep: 'A reunion in one room', risk: 'A skyline delays the emotional hook.',
    a: { title: 'Second seat', opening: 'Set two cups out.', payoff: 'A hand takes one.' },
    b: { title: 'Wrong order', opening: 'Two people swap cups.', payoff: 'They recognize the handwriting.' },
    pick: 'A', why: 'The empty seat reads faster without dialogue.',
  };
  const first = D.appendTurn(null, 'Paris', plan, 'standard');
  assert.equal(first.plan.review, undefined);
  const updated = D.appendTurn(first, 'Challenge it', D.direction.parse({...plan,brief:'Unapproved rewrite',review}), 'standard');
  const input = JSON.parse(D.creativeInput(updated, 'Develop A'));
  assert.deepEqual(input.project.review, review);
  assert.equal(input.project.brief, plan.brief);
  assert.equal(D.appendTurn(null, 'Pitch', {...plan, review}, 'standard').plan.brief, '');
  assert.equal(D.appendTurn(updated, 'Develop A', {...plan, brief:'Selected A', review:null}, 'standard').plan.brief, 'Selected A');
  assert.equal(input.project.decisions, plan.decisions);
  assert.ok(D.direction.safeParse({...plan,review:null}).success);
  for (const bad of [{pick:'C'}, {why:''}, {a:review.b, b:null}, {command:'generate'}])
    assert.equal(D.direction.safeParse({...plan,review:{...review,...bad}}).success,false);
});

test('creative critique requests go to discussion, production instructions stay in Create', async () => {
  const { asksForDirection } = await loadTs('interface/components/visio/conversation.ts');
  for (const line of ['Hey Luna, challenge my idea for a 20 second ad', 'Visio, critique my pitch', 'Give me a stronger hook', 'Brainstorm a reel', 'Can you review this script?'])
    assert.ok(asksForDirection(line,'Luna'), line);
  for (const line of ['Create a UGC ad', 'Review my videos', 'Make a film about a pitch', 'Export my edit'])
    assert.equal(asksForDirection(line,'Luna'),false,line);
});

test('Discuss renders the two pitches and recommendation without offering an unselected brief', () => {
  const panel = {};
  const source = readFileSync('src/interface/components/visio/DirectorPanel.tsx', 'utf8');
  new Function('exports','require',ts.transpileModule(source, {compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX,
  }}).outputText)(panel,k=>k.includes('visio-director') ? {} : require(k));
  const review = {
    keep:'A family meal',risk:'Too many cuts',pick:'B',why:'A clearer reveal',
    a:{title:'The table',opening:'Lay out the plates',payoff:'A guest arrives'},
    b:{title:'The door',opening:'Someone knocks',payoff:'Siblings reunite'},
  };
  const project = {id:'demo', title:'Dinner',revision:1,data:D.appendTurn(null,'Dinner',{...plan,review},'model')};
  const html = require('react-dom/server').renderToStaticMarkup(require('react').createElement(panel.DirectorPanel,{project}));
  for(const text of ['The table','The door','A clearer reveal','Too many cuts','Siblings reunite']) assert.ok(html.includes(text));
  assert.match(html,/disabled=""[^>]*>Review brief to create/);
});

test('discussion context is opt-in, scoped to the current message and never accepts media or actions', () => {
 const base={op:'talk',id:null,revision:0,said:'What next?',premium:false}
 const workspace={area:'editor',shots:8,picked:3,playheadSeconds:6,captions:2,selectedSeconds:1.5}
 const brand={product:'Tea',palette:'Gold',tone:'Calm',audience:'Runners',avoid:'Medical claims'}
 const context={workspace,brand}
 assert.deepEqual(D.directorCommand.parse({...base,context}).context,context)
 assert.deepEqual(JSON.parse(D.creativeInput(null, base.said,context)).context,context)
 assert.ok(!('context' in JSON.parse(D.creativeInput(null,base.said))))
 for (const invalid of [{workspace:{...workspace,shots:-1}},{workspace:{...workspace,url:'secret'}},{brand:{...brand,tone:'a@example.org'}},{approve:true},{brand:{...brand,product:' '}}]){
 assert.equal(D.directorCommand.safeParse({...base,context:invalid}).success,false)
 }
})

test('live workspace follows selection, counts only video and excludes media, IDs and free text', () => {
  const source = readFileSync('src/interface/components/visio/CollaborationPanel.tsx','utf8');
  const { outputText } = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}});
  const exports = {};
  const state = {clips:[
    {clip_type:'video',id:'later',start_ms:2000,end_ms:4500,asset_url:'private'},
    {clip_type:'caption',text:'private'},
    {clip_type:'video',id:'early',start_ms:0,end_ms:2000},
  ],selected_clip_id:'later',playhead_ms:2500};
  const root = {dataset:{totalShots:'4',picked:'2'}};
  const modules = {
    '@/interface/hooks/use-timeline-store': {useTimelineStore:{getState:()=>state}},
    './reel-steps':{reelDrivers:new Map([[root,{jobState:()=>({portraits:1,stills:2,clipUnits:4,clips:4,revision:'private'})}]])},
    './film-hooks':{filmDrivers:new Map([[root,{picked:()=>2,shots:()=>6,takeFor:()=>({number:4,id:'private'})}]])}
  };
  new Function('exports','require','document',outputText)(exports,k=>modules[k]??{},{querySelector:()=>root});
  const read = area=>exports.snapshot({area,shots:0});
  assert.deepEqual(read('editor'),{area:'editor',shots:2,picked:2,captions:1,playheadSeconds:2,selectedSeconds:2.5});
  state.selected_clip_id='early';
  assert.equal(read('editor').picked,1);
  assert.deepEqual(read('reel'),{area:'reel',shots:4,picked:2,stillsNeeded:2,clipsNeeded:4,estimatedUnits:7});
  assert.deepEqual(read('film'),{area:'film',shots:6,picked:2,take:4});
});

const production=await loadTs('core/services/visio/production.ts')
test('routing protects first frames, durations, manual choices and the enabled model set',async()=>{
 const {KIE_VIDEO_MODEL_FAMILIES:families}=await loadTs('core/config/kie-video-models.ts')
 const shot={cast:[],motion:'slow pan',visual:'tree'}
 for(let mask=0;mask<32;mask++){
 const active=families.filter((_,i)=>mask&(1<<i))
 for(const id of ['auto',...families.map(f=>f.id)]){
 const choice=production.routeShot(shot,id,active)
 if(!choice){assert.ok(!active.some(m=>m.exactFrame));continue}
 assert.ok(active.includes(choice.model)&&choice.model.exactFrame)
 assert.ok(choice.model.minSeconds<=5&&choice.model.maxSeconds>=5)
 assert.equal(choice.units,1)
 if(active.some(m=>m.exactFrame&&m.id===id)) assert.equal(choice.model.id,id)
 }}
 assert.equal(production.routeShot({...shot,motion:'rapid chase'},'auto',families).model.id,'seedance')
 assert.equal(production.routeShot(shot,'auto',families).model.id,'kling')
})

test('local checks flag wardrobe drift for a shared cast, prop readability and crowded timing',()=>{
 const shot={image:null,cast:['Ara'],visual:'She reads a letter in a red coat',motion:'rise then run',duration_s:2,prop_text:'',voiceover:'a much longer sentence than this beat can hold'}
 const prior={...shot,visual:'a blue coat'}
 assert.equal(production.shotChecks(shot,prior).length,4)
 assert.equal(production.shotChecks(shot,{...prior,cast:['Other']}).length,3)
 assert.equal(production.shotChecks({...shot,voiceover:'',prop_text:'Home',duration_s:5},shot).length,0)
 assert.equal(production.briefChecks('Same hero reads a message at 4K').length,3)
})
test('preferences are bounded and newer corrections replace prior choices',()=>{
 let all=[]
 for(let i=0;i<50;i++)all=production.learn(all,{kind:'keep',text:'idea '+i})
 all=production.learn(all,{kind:'avoid',text:'Idea 49'})
 assert.equal(all.length,8)
 assert.equal(all[0].kind,'avoid')
 assert.equal(production.learn(all,{kind:'fix',text:'me@example.org'}),all)
 assert.ok(D.collaboration.safeParse({lessons:all}).success)
 assert.ok(!D.collaboration.safeParse({lessons:[...all,all[0]]}).success)
 assert.ok(!D.collaboration.safeParse({playback:{second:1,cuts:0,still:false,dark:false,observed:true,image:'secret'}}).success)
})
test('the production route passes drafts to mounted destinations only',async()=>{
 assert.deepEqual(production.routeFor('Anime with narration'),['anime','voice','editor'])
 assert.deepEqual(production.routeFor('a UGC ad'),['ugc','editor'])
 assert.deepEqual(production.routeFor('city sunrise'),['reels','editor'])
 const code=readFileSync('src/interface/components/visio/handoff.ts','utf8')
 const out={};let off,received=''
 new Function('exports','require',ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(out,()=>({useEffect:f=>{off=f()}}))
 for(const studio of Object.keys(production.studios)){
 assert.equal(out.transfer(studio,'hello'),false)
 out.useVisioDraft(studio,t=>{received=t;return true})
 assert.equal(out.transfer(studio,'a'.repeat(501)),false)
 assert.equal(out.transfer(studio,studio),true)
 assert.equal(received,studio)
 off();assert.equal(out.transfer(studio,'again'),false)
 }
})
test('playback drops pixel information and resets movement signals on seek',async()=>{
 const {frameSignals}=await loadTs('interface/components/visio/playback.ts')
 const sample=frameSignals(),black=new Uint8ClampedArray(16),white=new Uint8ClampedArray(16).fill(255)
 for(let i=0;i<6;i++)sample(i*.4,black)
 assert.equal(sample(2.4,black).still,true)
 assert.equal(sample(2.8,white).cuts,1)
 assert.equal(sample(20,black).cuts,0)
 assert.deepEqual(sample(20.5),{second:20,observed:false,cuts:0,still:false,dark:false})
})
test('review batches prioritise risk, cap requests, cancel and stop on failure',async()=>{
 const {reviewBatch}=await loadTs('interface/components/visio/auto-review.ts')
 assert.deepEqual(production.reviewOrder([0,0,1,0,3,0]),[4,2,0])
 const checks=[1,1,3,4,5].map(index=>({index}))
 const output=[],controller=new AbortController()
 await reviewBatch(checks,controller.signal,r=>output.push(r.index),async c=>c)
 assert.deepEqual(output,[1,3,4])
 let count=0
 await assert.rejects(reviewBatch(checks,controller.signal,assert.fail,async()=>{count++;throw Error('busy')}))
 assert.equal(count,1)
 await assert.rejects(reviewBatch(checks,controller.signal,assert.fail,async c=>{controller.abort();return c}))
})

test('the director uses live frames only for that request, never persisting pixels',async()=>{
 const f=fixture()
 const image="data:image/jpeg;base64,/9j/AA=="
 const base={op:"talk",said:"What could change?",id:null,revision:0,premium:false}
 const frames=[{image,ms:20},{image,ms:620}]
 for(const bad of [[{image:"https://example.org/private",ms:1}],frames.slice().reverse(),Array(5).fill(frames[0]),[{ms:1,image:image+"A".repeat(90000)}]]){
  assert.ok((await f.call({...base,frames:bad})).error)
 }
 assert.equal(f.calls.length,0)
 const {project}=await f.call({...base,frames})
 assert.equal(f.calls[0].input[0].content.filter(c=>c.type==="input_image").length,2)
 assert.ok(!JSON.stringify(project).includes(image))
 await f.call({...base,id:project.id,revision:1})
 assert.equal(typeof f.calls[1].input,"string")
 assert.ok(!f.calls[1].input.includes(image))
})

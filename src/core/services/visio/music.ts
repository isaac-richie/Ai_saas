import type { MusicMode, MusicShape, MusicStyle } from "@/core/config/music"

/** What can be asked of Music Video. Nothing here spends anything: every paid step still waits for a yes. */
export type MusicStep = "next" | "start" | "retry" | "plan" | "pictures" | "approve" | "clips" | "finish" | "play" | "captions_on" | "captions_off" | "advanced" | "quick" | "undo"
/** Changes to where a shot starts and ends. All free. */
export type MusicCut = "split" | "join" | "shorter" | "longer"
export type MusicCommand =
  /** A new music video. The song, the singer's photo and the permission tick stay with the creator. */
  | { kind: "music_video"; prompt: string; look: MusicStyle | null; seconds: number | null; shape: MusicShape | null; mode: MusicMode | null }
  | { kind: "music_step"; step: MusicStep }
  /** One shot, 1-based; -1 for the last, null for the one picked on screen. */
  | { kind: "music_shot"; /** Film it, or film it again. */ action: "refilm" | "sing" | "scene" | MusicCut; shot: number | null }

/** The names of the styles themselves. Once a style is picked its name adds nothing to the idea. */
const LOOKS: [RegExp, MusicStyle][] = [
  [/\b(?:anime|manga)\b/gi, "anime"],
  [/\bblock[- ]part(?:y|ies)\b/gi, "block"],
  [/\b(?:home[- ](?:video|movie)|camcorder|vhs)\b/gi, "home"],
  [/\blate[- ]night\b/gi, "night"],
  [/\bgolden[- ]hour\b/gi, "golden"],
  [/\b(?:colou?r[- ])?studio\b/gi, "studio"],
  [/\b(?:choir|church)\b/gi, "choir"],
  [/\b(?:live(?: (?:stage|band|show))?|on stage|concert)\b/gi, "stage"],
  [/\b(?:night ?)?club\b/gi, "club"],
  [/\bstreet\b/gi, "street"],
]
/** Kinds of music that suit a style. These words stay in the idea: Afrobeats and salsa share a style, not a video. */
const GENRES: [RegExp, MusicStyle][] = [
  [/\b(?:afro ?-?beats?|afro ?-?pop|afro|highlife|dancehall|reggaeton|reggae|latin|salsa|soca)\b/i, "block"],
  [/\b(?:amapiano|house|edm|techno|electronic|disco)\b/i, "club"],
  [/\b(?:hip[- ]?hop|rap|drill|trap|grime)\b/i, "street"],
  [/\b(?:r ?(?:&|and|n) ?b|rnb|soul)\b/i, "night"],
  [/\b(?:gospel|worship|praise)\b/i, "choir"],
  [/\b(?:country|folk|acoustic|love|wedding)\b/i, "golden"],
  [/\b(?:indie|lo-?fi|retro|nostalgic|90s|1990s|nineties)\b/i, "home"],
  [/\b(?:rock|metal|punk|grunge)\b/i, "stage"],
  [/\b(?:k-?pop|pop)\b/i, "studio"],
]
export const musicLookNamed = (text: string): MusicStyle | null => [...LOOKS, ...GENRES].find(([pattern]) => text.search(pattern) >= 0)?.[1] ?? null
/** What a description still says once the style's own name is taken out. */
export const musicMood = (text: string) => LOOKS.reduce((left, [pattern]) => left.replace(pattern, " "), text).replace(/\s+/g, " ").trim()

const SHAPES: [RegExp, MusicShape][] = [[/\b(?:widescreen|landscape|horizontal|wide)\b/i, "16:9"], [/\b(?:vertical|portrait)\b/i, "9:16"], [/\bsquare\b/i, "1:1"]]
export const musicShapeNamed = (text: string): MusicShape | null => SHAPES.find(([pattern]) => pattern.test(text))?.[1] ?? null
export const musicModeNamed = (text: string): MusicMode | null => (/\bperformance\b/i.test(text) ? "performance" : /\b(?:story|storytelling|narrative)\b/i.test(text) ? "story" : null)
/** "Full song" is the longest there is. */
const FULL = /\b(?:full|whole|entire)(?:[ -](?:song|length|track))?\b/i

const ALL = "(?:(?:all|all of|every one of) )?(?:it|them|these|those|everything|all)"
const PICTURES = "(?:all )?(?:of )?(?:the |my |these |those )?(?:pictures|images|stills|photos)"
const SHOTS = "(?:all )?(?:of )?(?:the |my |these |those )?(?:shots|clips|scenes)"
const VIDEO = "(?:the |my |this )?(?:music )?video"
const GOOD = "(?:are|look|is|looks) (?:all )?(?:right|correct|good|great|fine|okay|ok|perfect)"

/** Said while the Music Video page is open. Whole phrases only, so a change to a picture is never taken for a step. */
const STEPS: [string, MusicStep][] = [
  ["(?:next|next step|continue|carry on|keep going|do the next step|what's next|what’s next)", "next"],
  ["(?:start|start (?:it|listening|" + VIDEO + "|(?:with )?(?:the|my|this) song)|listen to (?:the|my|this) song)", "start"],
  ["(?:retry|try again|try (?:the|my) song again|listen again)", "retry"],
  ["(?:(?:the |my )?(?:words|lyrics) " + GOOD + "|approve (?:the |my )?(?:words|lyrics)|plan (?:it|" + SHOTS + "|" + VIDEO + "))", "plan"],
  ["(?:make|create|generate|draw) (?:" + PICTURES + "|(?:the |my )?missing pictures)", "pictures"],
  ["(?:approve(?: " + ALL + "| " + PICTURES + "| " + SHOTS + ")?|" + PICTURES + " " + GOOD + "|they (?:all )?look (?:good|great|right|perfect))", "approve"],
  ["(?:(?:film|shoot|animate|record) (?:" + ALL + "|" + SHOTS + "|" + PICTURES + "|" + VIDEO + ")|(?:make|create|generate) (?:the |my )?clips)", "clips"],
  ["(?:(?:finish|complete|export|render|assemble|join|put together) (?:it|" + VIDEO + "|" + SHOTS + ")(?: together)?|put (?:it|" + VIDEO + "|" + SHOTS + ") together)", "finish"],
  ["(?:play|play (?:it|" + VIDEO + "|(?:the |my )?song|" + SHOTS + ")(?: back)?|watch (?:it|" + VIDEO + "))", "play"],
  ["(?:show|add|turn on|switch on) (?:the )?(?:lyrics|captions|subtitles)(?: on(?: the)? screen)?|(?:turn|switch) (?:the )?(?:lyrics|captions|subtitles) on|(?:lyrics|captions|subtitles) on", "captions_on"],
  ["(?:hide|remove|turn off|switch off) (?:the )?(?:lyrics|captions|subtitles)|(?:turn|switch) (?:the )?(?:lyrics|captions|subtitles) off|(?:lyrics|captions|subtitles) off", "captions_off"],
  ["(?:(?:switch|go|change|turn) (?:back )?(?:to |on )?|open |use |show )?(?:the )?advanced(?: mode| view| settings)?", "advanced"],
  ["(?:(?:switch|go|change) (?:back )?(?:to )?|open |use |show )?(?:the )?quick(?: mode| view)?", "quick"],
  ["(?:undo|take back)(?: (?:it|that|this|(?:the |my )?last (?:change|cut|edit|one)))?", "undo"],
]
const ON_PAGE = STEPS.map(([words, step]) => [new RegExp(`^(?:${words})$`, "i"), step] as const)

const SECONDS: Record<string, number> = { thirty: 30, sixty: 60, fifteen: 15, twenty: 20, forty: 40 }
const SHOT_KIND = /^(?:make|turn|change|switch) (?:it )?(?:in)?(?:to )?(?:be )?(?:a )?(scene|sing|singing)(?: shot)?$/i

const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"]
const THIS = "(?:it|this|that)(?: one| shot)?"
const CUTS: [RegExp, MusicCut][] = [
  [new RegExp(`^(?:(?:split|divide)(?: ${THIS})?(?: here| there)?|(?:split|divide|cut)(?: ${THIS})? (?:in|into) (?:two|2|half|halves)(?: shots| parts| pieces)?|cut ${THIS})$`, "i"), "split"],
  [new RegExp(`^(?:(?:trim|shorten)(?: ${THIS})?|make (?:${THIS} )?(?:a (?:bit|little) )?shorter)$`, "i"), "shorter"],
  [new RegExp(`^(?:(?:extend|lengthen)(?: ${THIS})?|make (?:${THIS} )?(?:a (?:bit|little) )?longer)$`, "i"), "longer"],
]
const JOIN = new RegExp(`^(?:join|merge|combine) ${THIS}(?: (?:and|with|to|into) (?:the )?(?:(?:next|following)(?: one| shot)?|(?:shot )?(\\d{1,2}|${NUMBERS.join("|")})))?$`, "i")

/** "Split shot three", "make this one shorter", "join shots 3 and 4": the cut itself, never a new picture. */
function readCut(action: string, findShot: FindShot): MusicCommand | null {
  const named = findShot(action.replace(/\bshots (?=\w+ (?:and|with|to)\b)/i, "shot ")), rest = (named?.rest ?? action).trim()
  const cut = named && /^cut$/i.test(rest) ? "split" : CUTS.find(([words]) => words.test(rest))?.[1]
  if (cut) return { kind: "music_shot", action: cut, shot: named?.shot ?? null }
  const join = rest.match(JOIN)
  if (!join) return null
  // A join always takes the shot after, so "join 4 with 3" is about shot 3.
  const other = join[1] ? NUMBERS.indexOf(join[1].toLowerCase()) + 1 || Number(join[1]) : null
  return { kind: "music_shot", action: "join", shot: named?.shot && other && other < named.shot ? other : named?.shot ?? null }
}

type FindShot = (text: string) => { shot: number | null; rest: string } | null

function newVideo(action: string): MusicCommand | null {
  const m = action.match(/^(?:(?:make|create|generate|build|plan|start|do|produce|give|shoot|film)(?: me| us)? )?((?:(?!music video)[^ ,.]+ ){0,7}?)music videos?\b[ ,:.-]*(.*)$/i)
  if (!m) return null
  // "A reel about a music video" is still a reel: the words before must only describe the video.
  if (!/^(?:my|the|this)$/i.test(m[1].trim()) && /\b(?:about|of|with|for|in|at|on|to|where|showing|like|from|my|the|this|reel|ad|ads|image|picture|photo|film|movie|add|open|edit|is|are|was)\b/i.test(m[1])) return null
  let seconds: number | null = null
  const timed = (text: string) => text
    .replace(/\b(?:one|1|a|two|2|three|3|four|4)[ -]minutes?(?: long)?\b/i, (m) => { seconds = 60 * (({ one: 1, a: 1, two: 2, three: 3, four: 4 } as Record<string, number>)[m.split(/[ -]/)[0].toLowerCase()] ?? parseInt(m, 10)); return " " })
    .replace(/(?:\b(?:for|lasting) )?\b(\d{1,3}|thirty|sixty|fifteen|twenty|forty)[ -]?(?:seconds?|secs?|s)\b(?: long)?/i, (_, n: string) => { seconds = SECONDS[n.toLowerCase()] ?? Number(n); return " " })
  if (FULL.test(m[1])) seconds = 240
  const adjectives = timed(m[1]).replace(/\b(?:an?|my|the|this|new|another|quick|short|vertical|portrait|widescreen|landscape|horizontal|wide|square|performance|story|storytelling|narrative|full|whole|entire|song|length|one)\b/gi, " ").replace(/\s+/g, " ").trim()
  // "... for the full song" is a length, not an idea.
  if (/^(?:for|of|with|to) (?:my|the) (?:full|whole|entire) (?:song|track)\b/i.test(m[2])) seconds = 240
  let rest = timed(m[2]).replace(/\s+/g, " ").trim()
  // "... for my song" and "... with my track" name the song, which only the creator can add.
  rest = rest.replace(/^(?:(?:for|with|to|from|using|of|out of) )(?:my|this|the|our|a) (?:new |own |latest |full |whole |entire )*(?:song|track|music|single)\b[ ,.:-]*(?:and )?/i, "")
  // "... in anime style" names the style; "... in a church" is a place too, so those words stay.
  const styled = rest.match(/^in (?:an? |the )?([a-z0-9&' -]{2,24}?) (?:look|style)\b[ ,.:-]*/i) ?? rest.match(/^in (anime|manga)\b[ ,.:-]*/i)
  const inStyle = styled && musicLookNamed(styled[1])
  if (inStyle) rest = rest.slice(styled[0].length)
  const place = rest.match(/^(?:set )?in (?:an? |the )?((?:night ?)?club|church|street)s?\b/i)
  const look = musicLookNamed(adjectives) ?? inStyle ?? (place ? musicLookNamed(place[1]) : null)
  const idea = rest.replace(/^(?:about|of|with|for|where|showing|that shows|set in|set on|set at)\b ?/i, (word) => (/^set/i.test(word) ? word : "")).replace(/^[ ,.:-]+|[ ,.:-]+$/g, "")
  const mood = musicMood(`${adjectives} ${inStyle ? styled[1] : ""}`)
  const prompt = [mood, idea].filter((part) => part.length >= 3).join(": ")
  return { kind: "music_video", prompt: prompt && prompt[0].toUpperCase() + prompt.slice(1), look, seconds, shape: musicShapeNamed(m[1]), mode: musicModeNamed(m[1]) }
}

/** Reads a Music Video request, or null when it is about something else. */
export function readMusicRequest(action: string, onPage: boolean, findShot: FindShot): MusicCommand | null {
  // Naming the music video makes a step clear from any page.
  if (onPage || /\bmusic video\b/i.test(action)) {
    for (const [pattern, step] of ON_PAGE) if (pattern.test(action)) return { kind: "music_step", step }
  }
  if (onPage) {
    const cut = readCut(action, findShot)
    if (cut) return cut
    const named = findShot(action), rest = named?.rest ?? action
    if (/^(?:re-?film|re-?shoot|redo|(?:film|shoot|animate)\b.*\bagain|(?:film|shoot|animate)(?: only| just)?$)\b/i.test(rest) && (named || /^(?:re-?film|re-?shoot|redo|film|shoot) (?:it|this)(?: again)?$/i.test(rest))) return { kind: "music_shot", action: "refilm", shot: named?.shot ?? null }
    const kind = rest.match(SHOT_KIND)?.[1] ?? (/^(?:make|have|let) (?:her|him|them|the singer) sing(?: it)?$/i.test(rest) ? "sing" : null)
    if (kind) return { kind: "music_shot", action: /^scene$/i.test(kind) ? "scene" : "sing", shot: named?.shot ?? null }
  }
  return newVideo(action)
}

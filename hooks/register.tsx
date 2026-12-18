import type { EngineInterface, Register, Timer } from 'claude-code'

import { COLUMNS, ROWS } from './claudia'
import type { Look, Said } from './claudia'
import { CLIPS } from './frames'
import type { Pose } from './frames'
import { IDLE, nextExpiry, poseAt, step } from './mood'
import type { Mood, MoodEvent } from './mood'

const POSES = Object.keys(CLIPS).join(' | ')
const USAGE = `Usage: /claudia on | off, sound voice | chime | off, or a pose to see it: ${POSES}`

// Rows of torso that stay behind the prompt box, and columns in from its right edge.
const TUCK = 1.5
const INSET = 2

// Any hook on a web tool keeps its calls from moving to the background, so those go unheard.
const HEARD = { tool: /^(?!Web(Fetch|Search)$)/ }

// A wait that is over sooner, answered or settled by itself, makes no sound.
const PATIENCE_MS = 1_000

const isSound = (word: unknown): word is Sound => typeof word === 'string' && Object.hasOwn(SOUNDS, word)
const isPose = (word: string): word is Pose => Object.hasOwn(CLIPS, word)

let mood: Mood = IDLE
let look: Pose = 'peek'
let expiry: Timer | undefined
let calls = 0
let alarm: Timer | undefined
let spoken = 0
let boops = 0
let isSqueaking = false
let said: Said | null = null
let lines = 0

async function refresh($: EngineInterface, event?: MoodEvent): Promise<void> {
  const now = await $.clock.now()
  if (event !== undefined) {
    mood = step(mood, event, now)
  }

  expiry?.cancel()
  const at = nextExpiry(mood, now)
  expiry = at === undefined ? undefined : $.clock.after(at - now, () => void record($))

  const next = poseAt(mood, now)
  if (next !== look) {
    look = next
    $.ui.invalidate('ui.render')
  }
}

/** Never rejects: a lost event costs a pose, and must cost the session nothing. */
const record = ($: EngineInterface, event?: MoodEvent): Promise<void> =>
  refresh($, event).catch(() => {})

const CHIME = 'chime'
const LINES = ['got-a-second', 'tag', 'mirror']
const BOOPS = ['boop-nose', 'boop-again', 'boop-limited']
const SOUNDS = {
  voice: 'Claudia will speak up when Claude needs you. She sounds like this.',
  chime: 'Claudia will chime when Claude needs you. It sounds like this.',
  off: 'Claudia is muted.',
}
type Sound = keyof typeof SOUNDS
const PLAY_ON_WINDOWS = [
  ...['powershell.exe', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command'],
  // PowerShell takes from a quarter second to most of one to start, so it says when the sound does.
  '$p = New-Object System.Media.SoundPlayer $env:CLAUDIA_SOUND; $p.Load(); [Console]::Out.WriteLine(1); $p.PlaySync()',
]

function say($: EngineInterface, line?: string): void {
  said = line === undefined ? null : { line, n: ++lines }
  $.ui.invalidate('ui.render')
}

/**
 * On Windows `$.audio.play` is left to the desktop app, which may play it only for the session in view,
 * and a wait matters most in the others. Elsewhere there is no powershell.exe, and the engine plays it.
 */
async function play($: EngineInterface, name: string): Promise<void> {
  const asset = `sounds/${name}.wav`
  let isPlaying = false
  try {
    const player = $.process.spawn({ argv: PLAY_ON_WINDOWS, env: { CLAUDIA_SOUND: `${$.plugin.root}/${asset}` } })
    for await (const { stream } of player) {
      if (stream === 'stdout' && !isPlaying) {
        isPlaying = true
        say($, name)
      }
    }
  } catch {
    if (!isPlaying) {
      say($, name)
      await $.audio.play({ asset }).catch(() => {})
    }
  } finally {
    say($)
  }
}

async function speakUp($: EngineInterface, sound: Sound): Promise<void> {
  if (sound !== 'off') {
    await play($, sound === 'chime' ? CHIME : (LINES[spoken++ % LINES.length] ?? CHIME))
  }
}

async function callOver($: EngineInterface): Promise<void> {
  const [isOff, sound] = await Promise.all([$.store.get('isOff'), $.store.get('sound')])
  if (isOff !== true) {
    await speakUp($, isSound(sound) ? sound : 'voice')
  }
}

/** One at a time: boops come faster than she can talk. */
async function squeak($: EngineInterface): Promise<void> {
  const sound = await $.store.get('sound')
  if (isSqueaking || (isSound(sound) && sound !== 'voice')) {
    return
  }
  isSqueaking = true
  try {
    await play($, BOOPS[boops++ % BOOPS.length] ?? CHIME)
  } finally {
    isSqueaking = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'claudia',
      description: 'Shows or hides Claudia above the prompt box, or plays one of her poses',
      argumentHint: `on | off | sound voice | sound chime | sound off | ${POSES}`,
      immediate: true,
    })
    await record($, { type: 'sessionStarted' })

    return next(e)
  })

  on('command.run', { command: 'claudia' }, async ($, e) => {
    const word = e.args.trim().toLowerCase()
    const answer = (text: string) => ({ text, isTextDisplayOnly: true as const })

    if (word === 'on' || word === 'off') {
      await $.store.set('isOff', word === 'off')
      $.ui.invalidate('ui.render')

      return answer(`Claudia is ${word}.`)
    }
    const sound = word.replace(/^sound\s+/, '')
    if (sound !== word && isSound(sound)) {
      await $.store.set('sound', sound)
      void speakUp($, sound)

      return answer(SOUNDS[sound])
    }
    if (!isPose(word)) {
      return answer(USAGE)
    }
    await record($, { type: 'asked', pose: word })

    return answer(`Claudia: ${word}`)
  })

  on('session.state', ($, e, next) => {
    if (e.status !== 'waiting') {
      alarm?.cancel()
      alarm = undefined
    } else if (alarm === undefined) {
      alarm = $.clock.after(PATIENCE_MS, () => void callOver($).catch(() => {}))
    }

    return next(e)
  })

  on('ui.message', async ($, e, next) => {
    if (e.data === 'boop') {
      void squeak($).catch(() => {})
      await record($, { type: 'booped' })
    }

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      await record($, { type: 'turnStarted' })
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await record($, { type: 'turnEnded', reason: e.reason, durationMs: e.durationMs })
    }

    return next(e)
  })

  on('tool.call', HEARD, async ($, e, next) => {
    if (e.agentId !== undefined) {
      return next(e)
    }
    const id = ++calls
    const started = record($, { type: 'toolStarted', id, tool: e.tool })

    try {
      return await next(e)
    } finally {
      void started.then(() => record($, { type: 'toolEnded', id }))
    }
  })

  // Raised only for a call that was allowed, so a refusal, which `tool.call` also reads as an error, is not heard.
  on('tool.run', HEARD, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined && ran.isError === true && !next.signal.aborted) {
      void record($, { type: 'toolFailed' })
    }

    return ran
  })

  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    const hasRoom =
      e.props.floatRows >= ROWS - TUCK && e.props.floatColumns >= COLUMNS + INSET
    if (e.surface !== 'desktop' || !hasRoom) {
      return next(e)
    }
    const pose: Look = (await $.store.get('isOff')) === true ? 'hidden' : look
    const { Box, Client } = $.ui.resolve(e)

    return (
      <Box width={0}>
        <Box position="absolute" anchor="above" right={INSET} bottom={-TUCK} width={COLUMNS} height={ROWS}>
          <Client key="claudia" module="./claudia.tsx" props={{ pose, said }} />
        </Box>
      </Box>
    )
  })
}

import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted, Plugin } from 'claude-code/testing'

import { ROWS } from './claudia'
import { CLIPS, EYE, HEIGHT, MOUTHS, PALETTE } from './frames'
import type { Pose } from './frames'
import { IDLE, nextExpiry, poseAt, step } from './mood'
import type { Mood, MoodEvent } from './mood'

const CELL = {
  plugin: 'claudia-peek',
  component: 'BesidePrompt',
  props: { maxColumns: 10, floatRows: 30, floatColumns: 90, isWorking: false, view: {} },
} as const

const NEIGHBOUR: Plugin = {
  name: 'neighbour',
  register(on) {
    on('ui.render', { component: 'BesidePrompt' }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return <Text>hi</Text>
    })
  },
}

const LONG_MS = 60_000
const SLEEPY_MS = 600_000
const SETTLED_MS = 1_200

const tool = (id: number, name: string): MoodEvent => ({ type: 'toolStarted', id, tool: name })
const answered = (durationMs: number): MoodEvent => ({ type: 'turnEnded', reason: 'answer', durationMs })
const after = (...events: MoodEvent[]): Mood =>
  events.reduce((mood, event) => step(mood, event, 0), IDLE)
const working = (...events: MoodEvent[]): Mood => after({ type: 'turnStarted' }, ...events)

describe('mood', () => {
  test('peeks while idle and thinks while working', () => {
    expect(poseAt(IDLE, 0)).toBe('peek')
    expect(poseAt(working(), 0)).toBe('think')
  })

  test('nods off ten minutes after the last turn, or after the session starts', () => {
    for (const idle of [working(answered(1)), after({ type: 'sessionStarted' })]) {
      expect(nextExpiry(idle, 0)).toBe(SLEEPY_MS)
      expect(poseAt(idle, SLEEPY_MS - 1)).toBe('peek')
      expect(poseAt(idle, SLEEPY_MS)).toBe('sleep')
      expect(nextExpiry(idle, SLEEPY_MS)).toBeUndefined()
    }
  })

  test('never sleeps through a turn, even when the session starts over inside it', () => {
    const mood = working({ type: 'sessionStarted' })
    expect(nextExpiry(mood, 0)).toBeUndefined()
    expect(poseAt(mood, SLEEPY_MS)).toBe('think')
  })

  test('a turn startles her only when she was asleep', () => {
    const idle = working(answered(1))
    const woken = step(idle, { type: 'turnStarted' }, SLEEPY_MS)
    expect(poseAt(woken, SLEEPY_MS)).toBe('wake')
    expect(poseAt(woken, SLEEPY_MS + 1_280)).toBe('think')
    expect(poseAt(step(idle, { type: 'turnStarted' }, SLEEPY_MS - 1), SLEEPY_MS - 1)).toBe('think')
  })

  test('the newest running tool gives the pose', () => {
    expect(poseAt(working(tool(1, 'Bash')), 0)).toBe('talk')
    expect(poseAt(working(tool(1, 'Bash'), tool(2, 'Write')), 0)).toBe('type')
    expect(poseAt(working(tool(1, 'Bash'), tool(2, 'Read')), 0)).toBe('read')
    expect(poseAt(working(tool(1, 'Bash'), tool(2, 'Agent')), 0)).toBe('think')
    expect(poseAt(working(tool(1, 'Bash'), tool(2, 'Edit'), { type: 'toolEnded', id: 2 }), 0)).toBe('talk')
  })

  test('an ended tool lingers two seconds', () => {
    const mood = working(tool(1, 'Edit'), { type: 'toolEnded', id: 1 })
    expect(poseAt(mood, 1_999)).toBe('type')
    expect(nextExpiry(mood, 0)).toBe(2_000)
    expect(poseAt(mood, 2_000)).toBe('think')
    expect(nextExpiry(mood, 2_000)).toBeUndefined()
  })

  test('a failure outranks running and lingering', () => {
    const mood = working(tool(1, 'Edit'), { type: 'toolEnded', id: 1 }, tool(2, 'Bash'), { type: 'toolFailed' })
    expect(poseAt(mood, 3_499)).toBe('facepalm')
    expect(nextExpiry(mood, 0)).toBe(2_000)
    expect(nextExpiry(mood, 2_000)).toBe(3_500)
    expect(poseAt(mood, 3_500)).toBe('talk')
  })

  test('how a turn ends decides the farewell', () => {
    expect(poseAt(working(answered(LONG_MS - 1)), 0)).toBe('peek')
    expect(poseAt(working(answered(LONG_MS)), 5_999)).toBe('dance')
    expect(poseAt(working(answered(LONG_MS)), 6_000)).toBe('peek')
    for (const reason of ['error', 'refusal'] as const) {
      const mood = working({ type: 'turnEnded', reason, durationMs: LONG_MS })
      expect(poseAt(mood, 3_499)).toBe('facepalm')
      expect(poseAt(mood, 3_500)).toBe('peek')
    }
    expect(poseAt(working({ type: 'turnEnded', reason: 'aborted', durationMs: LONG_MS }), 0)).toBe('peek')
  })

  test('a turn start clears what the last one left', () => {
    expect(poseAt(working(tool(1, 'Bash'), { type: 'toolFailed' }, { type: 'turnStarted' }), 0)).toBe('think')
  })

  test('a tool that outlives its turn changes nothing', () => {
    const ended = working(tool(1, 'Bash'), answered(1))
    expect(step(step(ended, { type: 'toolFailed' }, 0), { type: 'toolEnded', id: 1 }, 0)).toBe(ended)
  })
})

/** The engine beneath the mod: a tool runs until the test says how it went. */
function engine($: Engine, on: On) {
  const clock = mock.clock(on)
  mock.store(on)
  let finish = (_: { isError?: true }) => {}
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.run', async (_, e) => {
    if (e.tool === 'Bash' && e.command === 'lost') {
      throw new Error('lost')
    }
    const { isError } = await new Promise<{ isError?: true }>(resolve => {
      finish = resolve
    })

    return isError ? { isError, result: 'boom', text: 'boom' } : { result: { stdout: 'ok' }, text: 'ok', ref: 7 }
  })
  return {
    clock,
    start: (agentId?: string) => $.turn.start({ text: 'go', turnId: 't', ...(agentId && { agentId }) }),
    end: async (durationMs: number, agentId?: string) => {
      await $.turn.complete({ answer: '', durationMs, isAborted: false, turnId: 't', reason: 'answer', ...(agentId && { agentId }) })
      await clock.settle()
    },
    run: async (command: string, agentId?: string) => {
      const result = $.tool.call({ tool: 'Bash', command, ...(agentId && { agentId }) })
      result.catch(() => {})
      await clock.settle()

      return {
        finish: async (how: { isError?: true } = {}) => {
          finish(how)
          const settled = await result
          await clock.settle()

          return settled
        },
      }
    },
  }
}

type Cell = Mounted<'desktop', 'BesidePrompt'>

const isDrawn = async (ui: Cell) => (await ui.findAll({ type: 'Box', in: 'claudia' })).length > 1

/** The poses with a frame that is exactly what is drawn, at rest, whatever her eyes are doing over it. */
async function posesDrawn(ui: Cell): Promise<Pose[]> {
  const [, ...pixels] = await ui.findAll({ type: 'Box', in: 'claudia' })
  const drawn = pixels.map(({ props }) => [props.left, props.top, props.width, props.height, props.backgroundColor])

  return (Object.keys(CLIPS) as Pose[]).filter(pose =>
    CLIPS[pose].frames.some(rects => {
      const expected = rects.map(([x, y, w, h, color]) => [
        (x * 3) / 8,
        ROWS - ((HEIGHT - y) * 3) / 16,
        (w * 3) / 8,
        (h * 3) / 16,
        PALETTE[color],
      ])

      return drawn.length > 0 && JSON.stringify(expected) === JSON.stringify(drawn.slice(0, expected.length))
    }),
  )
}

describe('drawn', () => {
  test('a turn with a failing command, start to end', async ($, on) => {
    const { start, run, end, clock } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('peek')

    await start()
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('think')

    const call = await run('ls')
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('talk')

    await call.finish({ isError: true })
    await ui.advance(120)
    expect(await posesDrawn(ui)).toContain('facepalm')

    await clock.advance(3_500)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('think')

    await end(1_000)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('peek')
    await ui.unmount()
  })

  test('a long answer dances, then she stays', async ($, on) => {
    const { start, end, clock } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await start()
    await end(LONG_MS)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('dance')
    await clock.advance(6_000)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('peek')
    await ui.unmount()
  })

  test('she falls asleep when left alone, and a message startles her', async ($, on) => {
    const { start, end, clock } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await start()
    await end(1_000)
    await clock.advance(SLEEPY_MS)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('sleep')

    await start()
    await ui.advance(120)
    expect(await posesDrawn(ui)).toContain('wake')
    await clock.advance(1_280)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('think')
    await ui.unmount()
  })

  test('a result passes unchanged, and a quick command stays in sight', async ($, on) => {
    const { start, run } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await start()
    const call = await run('ls')
    expect(await call.finish()).toEqual({ result: { stdout: 'ok' }, text: 'ok', ref: 7 })
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('talk')
    await ui.unmount()
  })

  test('a refused call is no failure', async ($, on) => {
    const { start, run } = engine($, on)
    on('classic.PreToolUse', () => ({ deny: 'no' }))
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await start()
    const refused = await run('ls')
    expect(await refused.finish()).toMatchObject({ isError: true })
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toEqual(['talk'])
    await ui.unmount()
  })

  test('a call that throws leaves nothing running', async ($, on) => {
    const { start, run, clock } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await start()
    const lost = await run('lost')
    await expect(lost.finish()).rejects.toThrow()
    await clock.advance(2_000)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('think')
    await ui.unmount()
  })

  test("a subagent's events change nothing", async ($, on) => {
    const { start, run, end } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await start('a1')
    await start()
    const call = await run('ls', 'a1')
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('think')
    await call.finish({ isError: true })
    await end(LONG_MS, 'a1')
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('think')
    await ui.unmount()
  })

  test('a pose holds 900 ms before the next', async ($, on) => {
    const { start, run } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await start()
    await ui.advance(600)
    await run('ls')
    await ui.advance(180)
    expect(await posesDrawn(ui)).toContain('think')
    await ui.advance(300)
    expect(await posesDrawn(ui)).toContain('talk')
    await ui.unmount()
  })

  test('with less motion she neither slides nor loops', async ($, on) => {
    const { start } = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await ui.setMotionReduced(true)
    await start()
    await ui.advance(60)
    const still = await ui.drawn({ in: 'claudia' })
    expect(await posesDrawn(ui)).toContain('think')
    await ui.advance(5_000)
    expect(await ui.drawn({ in: 'claudia' })).toEqual(still)
    await ui.unmount()
  })

  test('/claudia plays a pose, hides her and brings her back', async ($, on) => {
    const { clock } = engine($, on)
    const ask = (args: string) =>
      $.command.run({ command: 'claudia', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await ask('Facepalm')
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('facepalm')
    await clock.advance(6_000)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('peek')

    expect((await ask('')).text).toContain('Usage')
    expect((await ask('toString')).text).toContain('Usage')
    await ask('off')
    await ui.advance(120)
    expect(await isDrawn(ui)).toBe(true)
    await ui.advance(240)
    expect(await isDrawn(ui)).toBe(false)
    await ask('on')
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('peek')
    await ui.unmount()
  })
})

const HEADROOM = Math.ceil(HEIGHT / 10)
const at = ([x, y]: readonly [number, number], aside = 0, below = 0) => {
  const fine = { x: ((x + 0.5 + aside) * 3) / 8, y: ((HEADROOM + y + 0.5 + below) * 3) / 16 }

  return { x: Math.floor(fine.x), y: Math.floor(fine.y), fine, in: 'claudia' }
}
const nose = CLIPS.peek.noses[0] ?? [0, 0]

describe('booped', () => {
  function booping($: Engine, on: On, { startsAt = Promise.resolve() } = {}) {
    const { clock } = engine($, on)
    const played: string[] = []
    let hush = () => {}
    on('process.spawn', async function* (_, e) {
      played.push(JSON.stringify(e))
      await startsAt
      yield { stream: 'stdout', text: '1\r\n' }
      await new Promise<void>(resolve => {
        hush = resolve
      })

      return { value: { code: 0, signal: null } }
    })

    return { clock, played, hush: () => hush() }
  }

  test('every clip knows where her nose is in every frame', () => {
    for (const { frames, noses } of Object.values(CLIPS)) {
      expect(noses).toHaveLength(frames.length)
    }
  })

  test('a click on her nose plays the boop and speaks, then passes', async ($, on) => {
    const { clock, played, hush } = booping($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await ui.advance(SETTLED_MS)
    await ui.pointer({ ...at(nose), type: 'down', button: 'left' })
    await ui.advance(40)
    expect(await posesDrawn(ui)).toEqual(['boop'])
    await clock.settle()
    expect(played).toHaveLength(1)
    expect(played[0]).toContain('/sounds/boop-nose.wav')

    await ui.pointer({ ...at(CLIPS.boop.noses[0] ?? nose), type: 'down', button: 'left' })
    await clock.settle()
    expect(played).toHaveLength(1)
    hush()
    await clock.settle()
    await ui.pointer({ ...at(CLIPS.boop.noses[0] ?? nose), type: 'down', button: 'left' })
    await clock.settle()
    expect(played).toHaveLength(2)
    expect(played[1]).toContain('/sounds/boop-again.wav')
    hush()

    await clock.advance(2_400)
    await ui.advance(2_400)
    expect(await posesDrawn(ui)).toContain('peek')
    await ui.unmount()
  })

  test('her mouth follows the line from when the sound starts, and rests after it', async ($, on) => {
    let start = () => {}
    const startsAt = new Promise<void>(resolve => {
      start = resolve
    })
    const { clock, hush } = booping($, on, { startsAt })
    const [patch] = MOUTHS.X
    const mouthsDrawn = async () =>
      (await ui.findAll({ type: 'Box', in: 'claudia' })).filter(
        ({ props }) =>
          patch !== undefined &&
          props.backgroundColor === PALETTE[patch[4]] &&
          props.width === (patch[2] * 3) / 8 &&
          props.height === (patch[3] * 3) / 16,
      ).length
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await ui.advance(SETTLED_MS)
    await ui.pointer({ ...at(nose), type: 'down', button: 'left' })
    await clock.settle()
    await ui.advance(400)
    expect(await mouthsDrawn()).toBe(0)

    start()
    await clock.settle()
    await ui.advance(400)
    expect(await mouthsDrawn()).toBe(1)
    await ui.advance(2_400)
    expect(await mouthsDrawn()).toBe(0)
    hush()
    await clock.settle()
    await ui.unmount()
  })

  test('a mouth goes only where her face is in front', () => {
    expect(CLIPS.facepalm.mouths.every(at => at === null)).toBe(true)
    expect(CLIPS.peek.mouths.every(at => at !== null)).toBe(true)
    for (const { frames, mouths } of Object.values(CLIPS)) {
      expect(mouths).toHaveLength(frames.length)
    }
  })

  test('a click beside it, another button or a passing pointer is no boop', async ($, on) => {
    const { clock, played } = booping($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await ui.advance(SETTLED_MS)
    await ui.pointer({ ...at(nose, 8), type: 'down', button: 'left' })
    await ui.pointer({ ...at(nose), type: 'down', button: 'right' })
    await ui.pointer({ ...at(nose), type: 'move' })
    await ui.advance(120)
    await clock.settle()
    expect(await posesDrawn(ui)).toContain('peek')
    expect(played).toHaveLength(0)
    await ui.unmount()
  })

  test('a boop keeps her awake', () => {
    const idle = working(answered(1))
    const woken = step(idle, { type: 'booped' }, SLEEPY_MS)
    expect(poseAt(woken, SLEEPY_MS)).toBe('boop')
    expect(poseAt(woken, SLEEPY_MS + 2_400)).toBe('peek')
  })
})

describe('watching', () => {
  /** How far each iris drawn over the frame stands from the middle of its eye, left eye first; none while she looks elsewhere. */
  async function irises(ui: Cell): Promise<number[]> {
    const boxes = await ui.findAll({ type: 'Box', in: 'claudia' })
    const lastFramed = boxes.findLastIndex(({ props }) => props.backgroundColor === PALETTE[EYE.white] && props.width === (4 * 3) / 8)
    const isOver = boxes.length - 1 - lastFramed === 2

    return isOver
      ? boxes
          .filter(({ props }) => props.backgroundColor === PALETTE[EYE.iris] && props.width === (2 * 3) / 8)
          .slice(-2)
          .map(({ props }, i) => (Number(props.left) * 8) / 3 - (nose[0] + [-5, 3][i]!))
      : []
  }

  async function watched($: Engine, on: On) {
    const made = engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    await ui.advance(SETTLED_MS)
    const look = async (aside: number, below = 0) => {
      await ui.pointer({ ...at(nose, aside, below), type: 'move' })
      await ui.advance(40)

      return irises(ui)
    }

    return { ...made, ui, look }
  }

  test('her eyes follow the mouse, and cross only at her nose', async ($, on) => {
    const { ui, look } = await watched($, on)
    expect(await irises(ui)).toEqual([])
    expect(await look(-15)).toEqual([-1, -1])
    expect(await look(15)).toEqual([1, 1])
    expect(await look(0)).toEqual([1, -1])
    expect(await look(0, -16)).toEqual([0, 0])
    await ui.unmount()
  })

  test('she looks after a mouse that left, then goes back to what she did', async ($, on) => {
    const { ui, look } = await watched($, on)
    await look(15)
    await ui.pointer({ ...at(nose, 15), type: 'leave' })
    await ui.advance(400)
    expect(await irises(ui)).toEqual([1, 1])
    await ui.advance(440)
    expect(await irises(ui)).toEqual([])
    await ui.unmount()
  })

  test('a mouse that rests on her bores her until it moves', async ($, on) => {
    const { ui, look } = await watched($, on)
    await look(-15)
    await ui.advance(4_000)
    expect(await irises(ui)).toEqual([])
    expect(await look(-14)).toEqual([-1, -1])
    await ui.unmount()
  })

  test('asleep, or with less motion, she does not watch', async ($, on) => {
    const { ui, look, clock, start, end } = await watched($, on)
    await ui.setMotionReduced(true)
    expect(await look(-15)).toEqual([])
    await ui.setMotionReduced(false)
    await start()
    await end(0)
    await clock.advance(SLEEPY_MS)
    await ui.advance(SETTLED_MS)
    expect(await posesDrawn(ui)).toContain('sleep')
    expect(await look(-15)).toEqual([])
    await ui.unmount()
  })
})

describe('heard', () => {
  function listening($: Engine, on: On, { hasPowerShell = true } = {}) {
    const { clock } = engine($, on)
    const played: unknown[] = []
    on('process.spawn', async function* (_, e) {
      if (!hasPowerShell) {
        throw new Error('not found')
      }
      played.push(e)
      yield { stream: 'stdout', text: '1\r\n' }

      return { value: { code: 0, signal: null } }
    })
    on('audio.play', (_, e) => {
      played.push(e)

      return { value: undefined }
    })
    on('session.state', (_, e) => ({ status: e.status }))

    return {
      clock,
      played,
      wait: () => $.session.state({ status: 'waiting', waitingFor: 'permission prompt' }),
      work: () => $.session.state({ status: 'busy' }),
      ask: (args: string) =>
        $.command.run({ command: 'claudia', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } }),
    }
  }

  test('she speaks up once for each wait, a new line each time', async ($, on) => {
    const { clock, played, wait, work } = listening($, on)
    await work()
    await clock.advance(5_000)
    expect(played).toHaveLength(0)

    await wait()
    await clock.advance(999)
    expect(played).toHaveLength(0)
    await clock.advance(1)
    expect(played).toHaveLength(1)
    expect(JSON.stringify(played[0])).toContain('/sounds/got-a-second.wav')
    await wait()
    await clock.advance(60_000)
    expect(played).toHaveLength(1)

    await work()
    await wait()
    await clock.advance(1_000)
    expect(played).toHaveLength(2)
    expect(JSON.stringify(played[1])).toContain('/sounds/tag.wav')
  })

  test('without PowerShell the engine plays it', async ($, on) => {
    const { clock, played, wait } = listening($, on, { hasPowerShell: false })
    await wait()
    await clock.advance(1_000)
    expect(played).toEqual([{ clip: { asset: 'sounds/got-a-second.wav' }, shouldLoop: false }])
  })

  test('a wait over within a second is silent', async ($, on) => {
    const { clock, played, wait, work } = listening($, on)
    await wait()
    await clock.advance(500)
    await work()
    await clock.advance(5_000)
    expect(played).toHaveLength(0)
  })

  test('muted, or off, she is silent', async ($, on) => {
    const { clock, played, wait, work, ask } = listening($, on)
    for (const [silence, restore] of [['sound off', 'sound chime'], ['off', 'on']] as const) {
      await ask(silence)
      const before = played.length
      await wait()
      await clock.advance(1_000)
      expect(played).toHaveLength(before)
      await work()
      await ask(restore)
    }
    expect(played).toHaveLength(1)
    expect(JSON.stringify(played[0])).toContain('/sounds/chime.wav')
    expect((await ask('sound loud')).text).toContain('Usage')
    expect((await ask('chime')).text).toContain('Usage')
  })
})

describe('left to the engine', () => {
  test('the terminal', async ($, on) => {
    engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'terminal' })
    expect(await ui.keepsBeneath()).toBe(true)
    await ui.unmount()
  })

  test('a desktop window too small for her', async ($, on) => {
    engine($, on)
    for (const cramped of [{ floatRows: 2 }, { floatColumns: 5 }]) {
      const ui = await $.ui.mount({ ...CELL, props: { ...CELL.props, ...cramped }, surface: 'desktop' })
      expect(await ui.keepsBeneath()).toBe(true)
      await ui.unmount()
    }
  })

  test("another mod's cell", { plugins: [NEIGHBOUR] }, async ($, on) => {
    engine($, on)
    const ui = await $.ui.mount({ ...CELL, surface: 'desktop' })
    expect(await ui.findAll({ type: 'Client' })).toHaveLength(1)
    expect(await ui.findAll({ type: 'Text', text: 'hi' })).toHaveLength(1)
    await ui.unmount()
  })
})

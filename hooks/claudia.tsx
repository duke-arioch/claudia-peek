import type { ClientModule, ClientPointerEvent } from 'claude-code'

import { CLIPS, EYE, HEIGHT, MOUTHS, PALETTE, WIDTH } from './frames'
import type { Pose, Rect, Shape } from './frames'
import { LIPS } from './lips'

export type Look = Pose | 'hidden'
/** A line that started playing: `n` tells this one from the last time she said it. */
export type Said = { line: string; n: number }
type Speech = Said & { since: number }

// Desktop draws a column as 8 CSS pixels and a row as 16, so a sprite pixel is 3 of them both ways.
const PX = 3 / 8
const PY = 3 / 16

const TICK_MS = 40
const RISE_MS = 350
const DUCK_MS = 250
const HOLD_MS = 900
const BOUNCE = 1.7
/** How far from the middle of her nose a click still lands on it, in sprite pixels. */
const NOSE_REACH = 4.5
/** This close to it, she narrows her eyes. */
const WARY_REACH = 10
/** How far off an eye's middle the mouse is before that eye turns. */
const TURN = 2
const SLANT = 0.4
const EYES = [-4, 4] as const
/** She loses interest in a mouse that rests, and looks after one that left. */
const STARE_MS = 4_000
const GLANCE_MS = 800
// Blank sprite rows on top, where the rise overshoots (by a tenth of the way at this BOUNCE).
const HEADROOM = Math.ceil(HEIGHT / 10)

export const COLUMNS = WIDTH * PX
export const ROWS = (HEIGHT + HEADROOM) * PY

type Point = { x: number; y: number }
type Turn = -1 | 0 | 1
type Gaze = { across: readonly Turn[]; down: Turn; isWary: boolean }
type Seen = Point & { until: number }

type View = {
  wanted: Look
  pose: Pose
  poseSince: number
  isUp: boolean
  turnedAt: number
  turnedFrom: number
  /** Sprite pixels below her resting place: HEIGHT is out of sight. */
  sunk: number
  frame: number
  gaze: Gaze | null
  heard: Said | null
  speech: Speech | null
  mouth: Shape | null
}

const DOWN: View = {
  wanted: 'hidden',
  pose: 'peek',
  poseSince: 0,
  isUp: false,
  turnedAt: 0,
  turnedFrom: HEIGHT,
  sunk: HEIGHT,
  frame: 0,
  gaze: null,
  heard: null,
  speech: null,
  mouth: null,
}

const easeOutBack = (t: number) => 1 + (BOUNCE + 1) * (t - 1) ** 3 + BOUNCE * (t - 1) ** 2

function sunkAt(isUp: boolean, from: number, elapsed: number): number {
  const t = Math.min(1, elapsed / (isUp ? RISE_MS : DUCK_MS))

  return Math.round(isUp ? from * (1 - easeOutBack(t)) : from + (HEIGHT - from) * t ** 2)
}

/** An eye stays in the middle when the mouse is mostly the other way off, so a far one never crosses her eyes. */
const turn = (off: number, otherWay: number): Turn =>
  Math.abs(off) <= Math.max(TURN, Math.abs(otherWay) * SLANT) ? 0 : off < 0 ? -1 : 1

/** Each eye turns by itself, so a mouse on her nose leaves her cross-eyed. */
function gazeAt(pose: Pose, frame: number, sunk: number, seen: Point | null): Gaze | null {
  const nose = CLIPS[pose].noses[frame]
  const eyes = CLIPS[pose].eyes[frame]
  if (seen === null || nose === undefined || !eyes) {
    return null
  }
  const x = seen.x - nose[0]
  const y = seen.y - sunk
  const below = y - eyes[0] - eyes[1] / 2

  return {
    across: EYES.map(eye => turn(x - eye, below)),
    down: turn(below, x),
    isWary: Math.hypot(x, y - nose[1]) <= WARY_REACH,
  }
}

const isSameGaze = (a: Gaze | null, b: Gaze | null) => JSON.stringify(a) === JSON.stringify(b)

/** Which mouth the line wants this long into it; none before it starts or after its last cue. */
function mouthAt(speech: Speech | null, now: number): Shape | null {
  const cues = speech === null ? undefined : LIPS[speech.line]
  if (speech === null || cues === undefined) {
    return null
  }
  const at = cues.findLastIndex(([ms]) => ms <= now - speech.since)

  return at < 0 || at === cues.length - 1 ? null : (cues[at]?.[1] ?? null)
}

/** Her mouth on the line, drawn over the one in the frame, unless something is in front of it. */
function speaking({ pose, frame, mouth }: View): Rect[] {
  const at = CLIPS[pose].mouths[frame]
  if (mouth === null || !at) {
    return []
  }

  return MOUTHS[mouth].map(([x, y, width, height, color]) => [at[0] + x, at[1] + y, width, height, color] as const)
}

/** Her eyes on the mouse, drawn over the ones in the frame. */
function watching({ pose, frame, gaze }: View): Rect[] {
  const nose = CLIPS[pose].noses[frame]
  const eyes = CLIPS[pose].eyes[frame]
  if (gaze === null || nose === undefined || !eyes) {
    return []
  }
  const { across, down, isWary } = gaze
  const lid = eyes[0] + (isWary ? 1 : 0)
  const rows = eyes[1] - (isWary ? 1 : 0)
  const tall = down === 0 ? rows : Math.max(2, rows - 1)
  const top = lid + 1 + (down === 1 ? rows - tall : 0)

  return EYES.flatMap((eye, i): Rect[] => {
    const left = nose[0] + eye - 2
    const iris = left + 1 + (across[i] ?? 0)

    return [
      ...(isWary ? [[left, lid - 1, 4, 1, EYE.skinlo] as const] : []),
      [left, lid, 4, 1, EYE.ink],
      [left, lid + 1, 4, rows, EYE.white],
      [iris, top, 2, tall, EYE.iris],
      [iris, top, 1, 1, EYE.glint],
    ]
  })
}

function tick(view: View, now: number, isStill: boolean, seen: Point | null): View {
  const { wanted } = view
  const isUp = wanted !== 'hidden'
  const isOutOfSight = view.sunk === HEIGHT
  if (!isUp && isOutOfSight) {
    return view
  }

  const isFreeToSwitch =
    isOutOfSight || wanted === 'facepalm' || wanted === 'dance' || wanted === 'boop' || now - view.poseSince >= HOLD_MS
  const isSwitching = isUp && isFreeToSwitch && (isOutOfSight || wanted !== view.pose)
  const pose = isSwitching ? wanted : view.pose
  const poseSince = isSwitching ? now : view.poseSince

  const isTurning = isUp !== view.isUp
  const turnedAt = isTurning ? now : view.turnedAt
  const turnedFrom = isTurning ? view.sunk : view.turnedFrom

  const { frameMs, order } = CLIPS[pose]
  const frame = isStill ? 0 : (order[Math.floor((now - poseSince) / frameMs) % order.length] ?? 0)
  const sunk = isStill ? (isUp ? 0 : HEIGHT) : sunkAt(isUp, turnedFrom, now - turnedAt)

  const gaze = isStill ? null : gazeAt(pose, frame, sunk, seen)

  const { heard } = view
  const speech = heard !== null && heard.n !== view.speech?.n ? { ...heard, since: now } : view.speech
  const mouth = isStill ? null : mouthAt(speech, now)

  const isSame =
    !isTurning &&
    !isSwitching &&
    frame === view.frame &&
    sunk === view.sunk &&
    isSameGaze(gaze, view.gaze) &&
    speech === view.speech &&
    mouth === view.mouth

  return isSame ? view : { wanted, pose, poseSince, isUp, turnedAt, turnedFrom, sunk, frame, gaze, heard, speech, mouth }
}

/** Where the mouse is in sprite pixels, her headroom taken off. */
const pointOf = ({ x, y, fine }: ClientPointerEvent): Point => ({
  x: (fine?.x ?? x + 0.5) / PX - 0.5,
  y: (fine?.y ?? y + 0.5) / PY - 0.5 - HEADROOM,
})

function isOnNose({ pose, frame, sunk }: View, { x, y }: Point): boolean {
  const nose = CLIPS[pose].noses[frame]
  if (nose === undefined || sunk === HEIGHT) {
    return false
  }

  return Math.hypot(x - nose[0], y - sunk - nose[1]) <= NOSE_REACH
}

const Claudia: ClientModule<{ pose: Look; said: Said | null }, View> = ({ pose: wanted, said }, surface) => {
  const { Box } = surface.elements
  const view = surface.state ?? DOWN

  if (surface.state === undefined) {
    let now = 0
    let seen: Seen | null = null
    surface.every(TICK_MS, () => {
      now += TICK_MS
      const before = surface.state ?? DOWN
      if (seen !== null && now >= seen.until) {
        seen = null
      }
      const after = tick(before, now, surface.isMotionReduced, seen)
      if (after !== before) {
        surface.setState(after)
      }
    })
    surface.onPointer(event => {
      if (event.type === 'leave') {
        seen = seen && { ...seen, until: now + GLANCE_MS }
      }
      // Both carry the place of the last move, not where the mouse is.
      if (event.type === 'leave' || event.type === 'enter') {
        return
      }
      const point = pointOf(event)
      seen = { ...point, until: now + STARE_MS }
      const before = surface.state ?? DOWN
      if (event.type === 'down' && event.button === 'left' && isOnNose(before, point)) {
        // Started here as well as by the mood that comes back, so she flinches at once, and at every boop in a row.
        surface.setState({ ...before, pose: 'boop', poseSince: now, frame: 0, gaze: null })
        surface.post('boop')
      }
    })
  }
  if (surface.state === undefined || view.wanted !== wanted || view.heard?.n !== said?.n) {
    surface.setState({ ...view, wanted, heard: said })
  }

  const rects =
    view.sunk === HEIGHT ? [] : [...(CLIPS[view.pose].frames[view.frame] ?? []), ...speaking(view), ...watching(view)]

  return (
    <Box width={COLUMNS} height={ROWS} overflow="hidden">
      {rects.map(([x, y, width, height, color]) => (
        <Box
          position="absolute"
          left={x * PX}
          top={(HEADROOM + view.sunk + y) * PY}
          width={width * PX}
          height={height * PY}
          backgroundColor={PALETTE[color]}
        />
      ))}
    </Box>
  )
}

export default Claudia

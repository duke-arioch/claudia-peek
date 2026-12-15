import type { ClientModule, ClientPointerEvent } from 'claude-code'

import { CLIPS, HEIGHT, PALETTE, WIDTH } from './frames'
import type { Pose } from './frames'

export type Look = Pose | 'hidden'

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
// Blank sprite rows on top, where the rise overshoots (by a tenth of the way at this BOUNCE).
const HEADROOM = Math.ceil(HEIGHT / 10)

export const COLUMNS = WIDTH * PX
export const ROWS = (HEIGHT + HEADROOM) * PY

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
}

const easeOutBack = (t: number) => 1 + (BOUNCE + 1) * (t - 1) ** 3 + BOUNCE * (t - 1) ** 2

function sunkAt(isUp: boolean, from: number, elapsed: number): number {
  const t = Math.min(1, elapsed / (isUp ? RISE_MS : DUCK_MS))

  return Math.round(isUp ? from * (1 - easeOutBack(t)) : from + (HEIGHT - from) * t ** 2)
}

function tick(view: View, now: number, isStill: boolean): View {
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

  const isSame = !isTurning && !isSwitching && frame === view.frame && sunk === view.sunk

  return isSame ? view : { wanted, pose, poseSince, isUp, turnedAt, turnedFrom, sunk, frame }
}

function isOnNose({ pose, frame, sunk }: View, { x, y, fine }: ClientPointerEvent): boolean {
  const nose = CLIPS[pose].noses[frame]
  if (nose === undefined || sunk === HEIGHT) {
    return false
  }
  const across = (fine?.x ?? x + 0.5) / PX - (nose[0] + 0.5)
  const down = (fine?.y ?? y + 0.5) / PY - (HEADROOM + sunk + nose[1] + 0.5)

  return Math.hypot(across, down) <= NOSE_REACH
}

const Claudia: ClientModule<{ pose: Look }, View> = ({ pose: wanted }, surface) => {
  const { Box } = surface.elements
  const view = surface.state ?? DOWN

  if (surface.state === undefined) {
    let now = 0
    surface.every(TICK_MS, () => {
      now += TICK_MS
      const before = surface.state ?? DOWN
      const after = tick(before, now, surface.isMotionReduced)
      if (after !== before) {
        surface.setState(after)
      }
    })
    surface.onPointer(event => {
      const before = surface.state ?? DOWN
      if (event.type === 'down' && event.button === 'left' && isOnNose(before, event)) {
        // Started here as well as by the mood that comes back, so she flinches at once, and at every boop in a row.
        surface.setState({ ...before, pose: 'boop', poseSince: now, frame: 0 })
        surface.post('boop')
      }
    })
  }
  if (surface.state === undefined || view.wanted !== wanted) {
    surface.setState({ ...view, wanted })
  }

  const rects = view.sunk === HEIGHT ? [] : (CLIPS[view.pose].frames[view.frame] ?? [])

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

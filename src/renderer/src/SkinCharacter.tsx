import React, { useRef, useState } from 'react'
import { useSkinImage } from './AccountAvatar'

type UV = readonly [number, number]
interface Part {
  name: string
  x: number
  y: number
  width: number
  height: number
  depth: number
  base: UV
  outer?: UV
  mirrored?: boolean
}

function skinParts(slim: boolean, legacy: boolean): Part[] {
  const arm = slim ? 3 : 4
  return [
    { name: 'head', x: 0, y: -12, width: 8, height: 8, depth: 8, base: [0, 0], outer: [32, 0] },
    { name: 'body', x: 0, y: -2, width: 8, height: 12, depth: 4, base: [16, 16], outer: [16, 32] },
    {
      name: 'right-arm',
      x: -4 - arm / 2,
      y: -2,
      width: arm,
      height: 12,
      depth: 4,
      base: [40, 16],
      outer: [40, 32]
    },
    {
      name: 'left-arm',
      x: 4 + arm / 2,
      y: -2,
      width: arm,
      height: 12,
      depth: 4,
      base: legacy ? [40, 16] : [32, 48],
      outer: [48, 48],
      mirrored: legacy
    },
    { name: 'right-leg', x: -2, y: 10, width: 4, height: 12, depth: 4, base: [0, 16], outer: [0, 32] },
    {
      name: 'left-leg',
      x: 2,
      y: 10,
      width: 4,
      height: 12,
      depth: 4,
      base: legacy ? [0, 16] : [16, 48],
      outer: [0, 48],
      mirrored: legacy
    }
  ]
}

const scale = 5.3
// Subpixel overlap covers rasterization gaps between separately composited faces.
const faceEdgeOverlap = 0.4
const startingAngle = { pitch: -9, yaw: -24 }

function Layer({
  part,
  uv,
  url,
  textureHeight,
  outer
}: {
  part: Part
  uv: UV
  url: string
  textureHeight: number
  outer: boolean
}) {
  const [u, v] = uv,
    { width: w, height: h, depth: d } = part,
    side = v + d,
    pad = outer ? (part.name === 'head' ? 1 : 0.5) : 0,
    left = part.mirrored ? u + d + w : u,
    right = part.mirrored ? u : u + d + w,
    faces = [
      { name: 'front', u: u + d, v: side, w, h, z: d, rotation: '', shade: 1 },
      { name: 'back', u: u + 2 * d + w, v: side, w, h, z: d, rotation: 'rotateY(180deg)', shade: 0.88 },
      { name: 'left', u: left, v: side, w: d, h, z: w, rotation: 'rotateY(-90deg)', shade: 0.86 },
      { name: 'right', u: right, v: side, w: d, h, z: w, rotation: 'rotateY(90deg)', shade: 0.91 },
      { name: 'top', u: u + d, v, w, h: d, z: h, rotation: 'rotateX(90deg)', shade: 1.05 },
      { name: 'bottom', u: u + d + w, v, w, h: d, z: h, rotation: 'rotateX(-90deg)', shade: 0.72 }
    ]
  return (
    <span
      className="skin-cuboid"
      data-part={part.name}
      data-layer={outer ? 'outer' : 'base'}
      style={{ left: part.x * scale, top: part.y * scale }}
    >
      {faces.map((face) => {
        const width = (face.w + pad) * scale,
          height = (face.h + pad) * scale,
          x = width / face.w,
          y = height / face.h,
          overlap = `scale(${1 + (2 * faceEdgeOverlap) / width}, ${1 + (2 * faceEdgeOverlap) / height})`,
          // On a bottom face the last atlas row meets the front of the cuboid.
          textureFlip = face.name === 'bottom' ? ' scaleY(-1)' : '',
          transform = `translate(-50%, -50%) ${face.rotation} translateZ(${((face.z + pad) * scale) / 2}px) ${overlap}${textureFlip}`
        return (
          <span
            key={face.name}
            className="skin-face"
            data-face={face.name}
            style={{
              width,
              height,
              backgroundImage: `url("${url}")`,
              backgroundSize: `${64 * x}px ${textureHeight * y}px`,
              backgroundPosition: `${-face.u * x}px ${-face.v * y}px`,
              transform: transform + (part.mirrored ? ' scaleX(-1)' : ''),
              filter: `brightness(${face.shade})`
            }}
          />
        )
      })}
    </span>
  )
}

export function SkinCharacter({ url, model }: { url?: string; model?: 'classic' | 'slim' }) {
  const { skin, textured } = useSkinImage(url),
    [angle, setAngle] = useState(startingAngle),
    drag = useRef<{ x: number; y: number }>(),
    legacy = skin.height === 32
  function rotate(yaw: number, pitch: number) {
    setAngle((current) => ({
      yaw: (current.yaw + yaw) % 360,
      pitch: Math.max(-45, Math.min(45, current.pitch + pitch))
    }))
  }
  return (
    <div
      className="skin-character"
      data-skin={textured ? 'texture' : 'fallback'}
      role="group"
      aria-label="皮肤预览，可拖动或用方向键旋转"
      title="拖动旋转"
      tabIndex={0}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX, y: event.clientY }
      }}
      onPointerMove={(event) => {
        if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
        rotate((event.clientX - drag.current.x) * 1.5, (drag.current.y - event.clientY) * 1.1)
        drag.current = { x: event.clientX, y: event.clientY }
      }}
      onLostPointerCapture={() => {
        drag.current = undefined
      }}
      onKeyDown={(event) => {
        const directions: Record<string, [number, number]> = {
          ArrowLeft: [-15, 0],
          ArrowRight: [15, 0],
          ArrowUp: [0, 10],
          ArrowDown: [0, -10]
        }
        const movement = directions[event.key]
        if (!movement) return
        event.preventDefault()
        rotate(...movement)
      }}
    >
      <span
        className="skin-model"
        aria-hidden="true"
        style={{ transform: `rotateX(${angle.pitch}deg) rotateY(${angle.yaw}deg)` }}
      >
        {skinParts(model === 'slim', legacy).map((part) => (
          <React.Fragment key={part.name}>
            <Layer part={part} uv={part.base} url={skin.url} textureHeight={skin.height} outer={false} />
            {textured && part.outer && (!legacy || part.name === 'head') && (
              <Layer part={part} uv={part.outer} url={skin.url} textureHeight={skin.height} outer />
            )}
          </React.Fragment>
        ))}
      </span>
    </div>
  )
}

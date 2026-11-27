import React, { useId, useState } from 'react'
import type { Instance } from '../../shared/types'

export const artworkUrl = (item: Instance, file?: string) =>
  file ? `moko-art://instance/${item.id}/${encodeURIComponent(file)}` : undefined

export function Terrain({ seed }: { seed: string }) {
  const id = useId().replace(/:/g, ''),
    theme = [...seed].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 3,
    palette = [
      ['#d5e4dc', '#b6ccbe', '#8fad9c', '#628a76', '#81a58c', '#506f62', '#adc8ba', '#dfe9ce'],
      ['#e8dfcf', '#d2c5a8', '#b2ad88', '#8b9574', '#adb590', '#6e7e67', '#c7c7aa', '#f5dfb8'],
      ['#d7e4e9', '#becfd5', '#9db7bc', '#6e9399', '#9ab6b2', '#57787e', '#bbd3d2', '#e5ece0']
    ][theme]
  return (
    <svg
      className="terrain-art"
      viewBox="0 0 800 360"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor={palette[0]} />
          <stop offset="1" stopColor={palette[1]} />
        </linearGradient>
      </defs>
      <path fill={`url(#${id})`} d="M0 0h800v360H0z" />
      <path
        fill="#fff"
        opacity=".42"
        d="M70 62h94v18H70zM96 48h44v14H96zM481 44h116v16H481zM513 30h52v14h-52z"
      />
      <path fill={palette[7]} d="M647 50h35v35h-35z" />
      <path
        fill={palette[2]}
        opacity=".55"
        d="M0 195h42v-20h42v-25h42v-30h38v30h37v20h37v38h66v-24h42v-38h42v-28h34v28h35v40h42v30h56v-38h38v-39h37v-26h35v26h42v38h40v30h61v153H0z"
      />
      <path
        fill={palette[2]}
        d="M0 225h54v-25h62v-24h74v25h70v21h71v29h111v-24h69v-30h62v-22h91v26h58v26h78v133H0z"
      />
      <path
        fill={palette[3]}
        d="M0 240h74v-20h89v20h75v21h96v34h80v65H0zM531 260h70v-33h87v-19h66v18h46v134H494v-58h37z"
      />
      <path
        fill={palette[4]}
        d="M0 240h74v-20h89v20h75v12h-89v-19H85v19H0zM531 260h70v-33h87v-19h66v18h46v13h-57v-18h-44v19h-87v33h-81z"
      />
      <path
        fill={palette[5]}
        opacity=".52"
        d="M0 300h58v30h40v30H0zM190 278h36v35h-36zM259 314h42v46h-42zM657 277h34v35h-34zM740 259h60v35h-60zM566 326h49v34h-49z"
      />
      <path fill={palette[6]} d="M334 295h160v15h-39v20h-46v30h-82v-22h31v-25h-24z" />
      <path fill={palette[5]} d="M111 177h11v43h-11zM636 180h10v47h-10z" />
      <path
        fill={palette[3]}
        d="M91 146h50v36H91zM101 131h31v15h-31zM617 150h49v35h-49zM627 136h29v14h-29z"
      />
      <path fill={palette[4]} d="M91 146h50v10H91zM101 131h31v9h-31zM617 150h49v10h-49z" />
    </svg>
  )
}

function GrassBlock() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" shapeRendering="crispEdges">
      <path fill="#dce8df" d="M0 0h64v64H0z" />
      <path fill="#729578" d="m10 22 22-11 22 11-22 12z" />
      <path fill="#a9bd8c" d="m10 22 22 12v23L10 45z" />
      <path fill="#5d7967" d="m32 34 22-12v23L32 57z" />
      <path fill="#8caf83" d="m10 22 22 12v9l-5-3v-5l-6-3v4l-5-3v-4l-6-3z" />
      <path fill="#769b70" d="m32 34 22-12v9l-5 3v-4l-7 4v5l-5 3v-5l-5 3z" />
      <path fill="#a5bd93" d="m20 21 7-4 7 4-7 4zM34 26l7-4 6 3-7 4z" />
      <path fill="#94a477" d="m16 39 6 3v5l-6-3zM25 45l4 2v5l-4-2z" />
      <path fill="#496957" d="m39 44 5-3v5l-5 3zM48 37l4-2v5l-4 2z" />
    </svg>
  )
}

export function InstanceIcon({ item, className = '' }: { item: Instance; className?: string }) {
  const file = item.artwork?.icon ?? item.artwork?.project,
    url = artworkUrl(item, file),
    [failed, setFailed] = useState('')
  return (
    <span className={`instance-art-icon ${className}`}>
      {url && failed !== url ? <img src={url} alt="" onError={() => setFailed(url)} /> : <GrassBlock />}
    </span>
  )
}

export function InstanceCover({
  item,
  className = '',
  showBadges = true
}: {
  item: Instance
  className?: string
  showBadges?: boolean
}) {
  const cover = artworkUrl(item, item.artwork?.cover),
    project = artworkUrl(item, item.artwork?.project),
    [failed, setFailed] = useState('')
  return (
    <div className={`game-cover ${className}`}>
      <Terrain seed={item.id} />
      {cover && failed !== cover && (
        <img className="custom-cover" src={cover} alt="" onError={() => setFailed(cover)} />
      )}
      {!cover && project && failed !== project && (
        <img className="project-cover-logo" src={project} alt="" onError={() => setFailed(project)} />
      )}
      {showBadges && <span className="version-chip">{item.minecraft}</span>}
      {showBadges && item.origin === 'local' && <span className="local-game-chip">本机已有</span>}
    </div>
  )
}

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import {
  Piano,
  Drum,
  Guitar,
  Waves,
  AudioLines,
  Bell,
  Wind,
  LockKeyhole,
  Plus,
  Minus,
  Magnet,
  MousePointer2,
  PencilLine,
  Eraser,
  ChevronDown,
  Focus,
  Columns3,
  Maximize2,
} from 'lucide-react'
import { bar, clamp, colors, noteName, pad } from './music'
import type { Note, Track, Project, Range } from './music'

export function instrumentIcon(inst: string) {
  const n = inst.startsWith('sf:') ? Number(inst.split(':')[2]) : -1
  if (inst === 'drums' || inst.startsWith('sf:128')) return Drum
  if (['bass', 'guitar'].includes(inst) || (n >= 24 && n < 40)) return Guitar
  if (inst === 'bell') return Bell
  if (inst === 'flute') return Wind
  if (['pad', 'strings'].includes(inst)) return Waves
  if (['keys', 'piano'].includes(inst) || (n >= 0 && n < 8)) return Piano
  return AudioLines
}
export const tint = (color: string) => ({ '--color': color }) as CSSProperties

interface Props {
  project: Project
  track: Track
  pos: number
  playing: boolean
  range: Range
  select: (s: Range) => void
  seek: (tick: number) => void
  change: (t: Track, fields: Partial<Track>) => void
  presets: Record<string, string>
  add: () => void
  loop: boolean
}

const Blocks = memo(function Blocks({
  track,
  barTicks,
  scale,
  bars,
  markers,
}: {
  track: Track
  barTicks: number
  scale: number
  bars: number
  markers: Project['markers']
}) {
  const regions = useMemo(() => {
    const groups = new Map<number, Note[]>()
    const boundaries = [0, ...markers.map((m) => Math.floor(m[0] / barTicks)), bars]
    for (const n of track.notes) {
      const b = Math.floor(n[0] / barTicks)
      let first = 0
      for (const m of boundaries) {
        if (m > b) break
        first = m
      }
      const start = first + 4 * Math.floor((b - first) / 4)
      if (!groups.has(start)) groups.set(start, [])
      groups.get(start)!.push(n)
    }
    const pitches = track.notes.map((n) => n[2])
    if (!pitches.length) return []
    const low = pitches.reduce((a, b) => Math.min(a, b)),
      high = pitches.reduce((a, b) => Math.max(a, b))
    return [...groups].map(([b, notes]) => {
      const end = Math.min(
        b + 4,
        boundaries.find((m) => m > b)!,
        Math.ceil(notes.reduce((max, n) => Math.max(n[0] + n[1], max), 0) / barTicks),
      )
      const path = notes
        .map(
          ([t, d, m]) =>
            'M' +
            ((t / barTicks - b) * scale).toFixed(1) +
            ' ' +
            (3 + (24 * (high - m)) / Math.max(1, high - low)).toFixed(1) +
            'h' +
            Math.max(2, (d / barTicks) * scale - 0.6).toFixed(1),
        )
        .join('')
      return { b, end, path }
    })
  }, [track, barTicks, scale, bars, markers])
  return regions.map(({ b, end, path }) => (
    <div key={b} className="block" style={{ left: b * scale + 1, width: (end - b) * scale - 3 }}>
      <svg width="100%" height="100%" viewBox={'0 0 ' + (end - b) * scale + ' 30'} preserveAspectRatio="none">
        <path d={path} fill="none" stroke="currentColor" strokeWidth="2.15" />
      </svg>
    </div>
  ))
})

export function Timeline({
  project: p,
  track,
  range,
  select,
  pos,
  playing,
  seek,
  change,
  presets,
  add,
  loop,
}: Props) {
  const [scale, zoom] = useState(59)
  const [drag, setDrag] = useState<number | null>(null)
  const [draft, setDraft] = useState<Range | null>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const unit = bar(p),
    w = p.bars * scale,
    r = draft || range
  const tick = (e: PointerEvent<HTMLDivElement>) =>
    clamp(
      Math.round(((e.clientX - e.currentTarget.getBoundingClientRect().left) * unit) / scale),
      0,
      p.bars * unit - 1,
    )
  useEffect(() => {
    const s = scroll.current!
    const x = (pos / unit) * scale
    if (playing && (x - s.scrollLeft > s.clientWidth - 250 || x < s.scrollLeft))
      s.scrollLeft = Math.max(0, x - 45)
  }, [pos, playing, scale, unit])
  const interval = scale < 40 ? 4 : scale < 64 ? 2 : 1
  return (
    <section className="arrange">
      <div className="toolstrip">
        <div className="trackTitle">
          <Columns3 size={16} />
          编曲<span className="count">{pad(p.tracks.length)}</span>
          <button title="添加音轨" onClick={add}>
            <Plus />
          </button>
        </div>
        <span className="selectionText">
          {Math.floor(r.start / unit) + 1} – {Math.ceil(r.end / unit)} 小节
        </span>
        <span className="muted hint">拖动标尺选区</span>
        <div className="spacer" />
        <button title="缩小时间线" onClick={() => zoom(Math.max(18, scale - 10))}>
          <Minus />
        </button>
        <input
          type="range"
          aria-label="时间线缩放"
          min={18}
          max={154}
          value={scale}
          onChange={(e) => zoom(+e.target.value)}
        />
        <button title="放大时间线" onClick={() => zoom(Math.min(154, scale + 10))}>
          <Plus />
        </button>
        <button
          title="适应工程"
          onClick={() => zoom(clamp((scroll.current!.clientWidth - 222) / p.bars, 18, 154))}
        >
          <Maximize2 />
        </button>
      </div>
      <div className="tracks scroll" ref={scroll}>
        <div
          style={
            { width: w + 220, minWidth: '100%', position: 'relative', '--bar': scale + 'px' } as CSSProperties
          }
        >
          <div className="timelineHead">
            <div className="caption">
              音轨<span>静音 / 独奏</span>
            </div>
            <div
              className="ruler"
              style={{ width: w }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                setDrag(tick(e))
              }}
              onPointerMove={(e) => {
                if (drag !== null) {
                  const y = tick(e)
                  setDraft({
                    ...range,
                    start: Math.floor(Math.min(drag, y) / unit) * unit,
                    end: (Math.floor(Math.max(drag, y) / unit) + 1) * unit,
                  })
                }
              }}
              onPointerUp={(e) => {
                if (drag !== null && draft && Math.abs(tick(e) - drag) > (unit * 3) / scale) {
                  select(draft)
                  seek(draft.start)
                } else seek(tick(e))
                setDraft(null)
                setDrag(null)
              }}
            >
              <div
                className={'range ' + (loop ? 'on' : '')}
                style={{ left: (r.start / unit) * scale, width: ((r.end - r.start) / unit) * scale }}
              />
              {Array.from({ length: Math.ceil(p.bars / interval) }, (_, i) => (
                <span key={i} style={{ left: i * interval * scale }}>
                  {i * interval + 1}
                </span>
              ))}
              {p.markers.map(([t, label]) => (
                <i key={t} style={{ left: (t / unit) * scale }}>
                  {label}
                </i>
              ))}
              <div className="needle" style={{ left: (pos / unit) * scale }} />
            </div>
          </div>
          {p.tracks.map((t, i) => {
            const Icon = instrumentIcon(t.instrument)
            return (
              <div
                key={t.id}
                className={
                  'trackRow ' +
                  (t.id === track.id ? 'selected ' : '') +
                  (t.mute || (!t.solo && p.tracks.some((x) => x.solo)) ? 'dim' : '')
                }
                style={tint(colors[i % colors.length])}
              >
                <div className="channel" onClick={() => select({ ...range, track: t.id })}>
                  <small>{pad(i + 1)}</small>
                  <b className="instIcon">
                    <Icon size={17} />
                  </b>
                  <div className="trackName">
                    <strong>{t.name}</strong>
                    <span>{presets[t.instrument]}</span>
                  </div>
                  {t.locked && <LockKeyhole size={12} />}
                  {(['mute', 'solo'] as const).map((f) => (
                    <button
                      key={f}
                      title={f === 'mute' ? '静音' : '独奏'}
                      className={t[f] ? f : ''}
                      onClick={(e) => {
                        e.stopPropagation()
                        change(t, { [f]: !t[f] })
                      }}
                    >
                      {f === 'mute' ? 'M' : 'S'}
                    </button>
                  ))}
                </div>
                <div
                  className="lane"
                  style={{ width: w }}
                  onClick={(e) => {
                    const at = clamp(
                      Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / scale),
                      0,
                      p.bars - 1,
                    )
                    const start = Math.floor(at / 4) * 4
                    select({ track: t.id, start: start * unit, end: Math.min(p.bars, start + 4) * unit })
                    seek(at * unit)
                  }}
                >
                  <Blocks track={t} scale={scale} barTicks={unit} bars={p.bars} markers={p.markers} />
                </div>
              </div>
            )
          })}
          <div className="cursor" style={{ left: 220 + (pos / unit) * scale, top: 44 }} />
        </div>
      </div>
    </section>
  )
}

type EditProps = {
  project: Project
  range: Range
  track: Track
  pos: number
  playing: boolean
  replace: (notes: Note[]) => void
  seek: (t: number) => void
  audition: (m: number) => void
}
type Drag = { index: number; kind: 'move' | 'length' | 'velocity'; orig: Note; x: number; y: number }
const row = 17,
  height = 128 * row
export function PianoRoll({
  project: p,
  range: r,
  track: t,
  pos,
  playing,
  replace,
  seek,
  audition,
}: EditProps) {
  const unit = bar(p)
  const [tool, setTool] = useState('move')
  const [snap, setSnap] = useState(240)
  const [sel, setSel] = useState(-1)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [draft, setDraft] = useState<Note[] | null>(null)
  const [scale, zoom] = useState(218)
  const notes = draft || t.notes
  const panel = useRef<HTMLDivElement>(null)
  const W = p.bars * scale
  const x = (tick: number) => (tick / unit) * scale
  const y = (m: number) => (127 - m) * row
  const bottom = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const center = () => {
    const s = panel.current!
    let set = t.notes.filter((n) => n[0] >= r.start && n[0] < r.end)
    if (!set.length) set = t.notes
    const m = set.length ? set.reduce((a, b) => a + b[2], 0) / set.length : 62
    s.scrollLeft = x(r.start)
    s.scrollTop = y(m) - s.clientHeight / 2 + row
  }
  useEffect(() => {
    center()
  }, [r.start, r.end, t.id, scale])
  useEffect(() => {
    setSel(-1)
    setDraft(null)
    setDrag(null)
  }, [t.notes])
  useEffect(() => {
    if (playing) {
      const s = panel.current!
      if (x(pos) - s.scrollLeft >= s.clientWidth - 69 || x(pos) < s.scrollLeft) s.scrollLeft = x(pos)
    }
  }, [pos, playing])
  function remove(i: number) {
    if (i < 0 || t.locked) return
    replace(t.notes.filter((_, idx) => idx !== i))
    setSel(-1)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,select,textarea') || document.querySelector('dialog'))
        return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        remove(sel)
      }
      if (e.key === 'Escape') {
        setDraft(null)
        setDrag(null)
        setSel(-1)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function place(e: PointerEvent<HTMLDivElement>) {
    if (t.locked || e.button !== 0) return
    const box = e.currentTarget.getBoundingClientRect()
    const m = clamp(127 - Math.floor((e.clientY - box.top) / row), 0, 127)
    const at = Math.floor(((e.clientX - box.left) * unit) / scale / snap) * snap
    if (tool === 'draw') {
      const n: Note = [at, Math.min(snap * 2, p.bars * unit - at), m, 96]
      replace([...t.notes, n])
      audition(m)
    }
    setSel(-1)
  }
  function begin(e: PointerEvent<HTMLDivElement>, i: number, velocity = false) {
    e.stopPropagation()
    if (t.locked) return
    if (e.button === 2 || tool === 'erase') {
      remove(i)
      return
    }
    const resize = e.clientX > e.currentTarget.getBoundingClientRect().right - 6
    e.currentTarget.setPointerCapture(e.pointerId)
    setSel(i)
    setDrag({
      index: i,
      kind: velocity ? 'velocity' : resize ? 'length' : 'move',
      orig: notes[i],
      x: e.clientX,
      y: e.clientY,
    })
    if (!velocity) audition(notes[i][2])
  }
  function move(e: PointerEvent) {
    if (!drag || t.locked) return
    const { index, kind, orig } = drag
    const dx = Math.round(((e.clientX - drag.x) * unit) / scale / snap) * snap
    const dy = drag.y - e.clientY
    const n: Note = [...orig]
    if (kind === 'velocity') n[3] = clamp(Math.round(n[3] + dy * 2.7), 1, 127)
    if (kind === 'length') n[1] = clamp(n[1] + dx, Math.min(snap, n[1]), p.bars * unit - n[0])
    if (kind === 'move') {
      n[0] = clamp(n[0] + dx, 0, p.bars * unit - n[1])
      n[2] = clamp(n[2] + Math.round(dy / row), 0, 127)
    }
    const a = t.notes.slice()
    a[index] = n
    setDraft(a)
  }
  function finish() {
    if (draft && drag) {
      const n = draft[drag.index]
      if (n[2] !== drag.orig[2]) audition(n[2])
      if (n.some((v, i) => v !== drag.orig[i])) replace(draft)
      setSel(-1)
    }
    setDrag(null)
    setDraft(null)
  }
  // Avoid rebuilding thousands of note and velocity elements on every transport frame.
  const glyphs = useMemo(
    () => ({
      notes: notes.map(([at, d, m], i) => (
        <div
          key={i}
          className={'note ' + (sel === i ? 'chosen' : '')}
          onPointerDown={(e) => begin(e, i)}
          style={{ left: x(at), top: y(m) + 1, width: Math.max(5, x(d) - 1), height: row - 2 }}
        >
          {x(d) > 30 ? noteName(m) : ''}
          <i />
        </div>
      )),
      velocity: notes.map(([at, , m, v], i) => (
        <div
          key={i}
          className={'vel ' + (sel === i ? 'chosen' : '')}
          title={noteName(m) + ' · ' + v}
          style={{ left: x(at), height: Math.max(5, (v / 127) * 85) + '%' }}
          onPointerDown={(e) => begin(e, i, true)}
        />
      )),
    }),
    [notes, t, sel, scale, unit, tool],
  )
  return (
    <section
      className="roll"
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onContextMenu={(e) => e.preventDefault()}
      style={{ '--bar': scale + 'px', '--grid': x(snap) + 'px' } as CSSProperties}
    >
      <div className="toolstrip">
        <Piano size={17} />
        钢琴卷帘{' '}
        <span className="voiceLabel">
          <i />
          {t.name}
        </span>
        <div className="group">
          {(
            [
              ['move', MousePointer2, '选择 / 移动 · 双击添加'],
              ['draw', PencilLine, '绘制音符'],
              ['erase', Eraser, '擦除音符'],
            ] as const
          ).map(([v, Icon, title]) => (
            <button key={v} title={title} className={tool === v ? 'active' : ''} onClick={() => setTool(v)}>
              <Icon />
            </button>
          ))}
        </div>
        {t.locked ? (
          <LockKeyhole size={15} />
        ) : (
          notes[sel] && (
            <span className="muted">
              {noteName(notes[sel][2])} · 力度 {notes[sel][3]}
            </span>
          )
        )}
        <div className="spacer" />
        <Magnet size={15} />
        <label className="snap">
          <select aria-label="吸附" value={snap} onChange={(e) => setSnap(+e.target.value)}>
            {[960, 480, 320, 240, 120, 60].map((n) => (
              <option key={n} value={n}>
                1/{3840 / n}
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </label>
        <button title="缩小卷帘" onClick={() => zoom(Math.max(90, scale - 40))}>
          <Minus />
        </button>
        <button title="放大卷帘" onClick={() => zoom(Math.min(770, scale + 40))}>
          <Plus />
        </button>
        <button title="定位到选区" onClick={center}>
          <Focus />
        </button>
      </div>
      <div className="rollRuler" ref={ruler}>
        <div className="fixed">小节</div>
        <div
          style={{ width: W }}
          onClick={(e) =>
            seek(Math.floor(((e.clientX - e.currentTarget.getBoundingClientRect().left) * unit) / scale))
          }
        >
          {Array.from({ length: p.bars }, (_, i) => (
            <span key={i} style={{ left: i * scale }}>
              {i + 1}
            </span>
          ))}
        </div>
      </div>
      <div
        ref={panel}
        className="notes scroll"
        onScroll={(e) => {
          bottom.current!.scrollLeft = ruler.current!.scrollLeft = e.currentTarget.scrollLeft
        }}
      >
        <div className="sheet" style={{ height, width: W + 60 }}>
          <div className="keyboard">
            {Array.from({ length: 128 }, (_, i) => 127 - i).map((m) => (
              <div
                key={m}
                className={noteName(m).includes('♯') ? 'black' : ''}
                style={{ height: row }}
                onPointerDown={() => audition(m)}
              >
                {m % 12 === 0 ? noteName(m) : ''}
              </div>
            ))}
          </div>
          <div
            className={'paper ' + tool}
            style={{ width: W }}
            onPointerDown={place}
            onDoubleClick={(e) => {
              if (tool !== 'move' || t.locked || e.target !== e.currentTarget) return
              const box = e.currentTarget.getBoundingClientRect()
              const m = 127 - Math.floor((e.clientY - box.top) / row),
                at = Math.floor((e.clientX - box.left) / x(snap)) * snap
              replace([...notes, [at, Math.min(snap * 2, p.bars * unit - at), m, 96]])
              audition(m)
            }}
          >
            {Array.from({ length: 128 }, (_, i) => 127 - i).map((m) => (
              <div
                key={m}
                className={'band ' + (noteName(m).includes('♯') ? 'dark' : '')}
                style={{ top: y(m), height: row }}
              />
            ))}
            <div className="lines" />
            {glyphs.notes}
            <div className="cursor" style={{ left: x(pos) }} />
          </div>
        </div>
      </div>
      <div className="velocity" ref={bottom}>
        <div className="fixed">力度</div>
        <div style={{ width: W }}>
          {glyphs.velocity}
          <div className="cursor" style={{ left: x(pos) }} />
        </div>
      </div>
    </section>
  )
}

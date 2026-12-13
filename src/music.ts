export type Note = [number, number, number, number]
export interface Track {
  id: string
  name: string
  instrument: string
  volume: number
  pan: number
  reverb: number
  mute: boolean
  solo: boolean
  locked: boolean
  notes: Note[]
}
export interface Project {
  name: string
  meter: [number, number]
  bars: number
  tempo: [number, number][]
  markers: [number, string][]
  tracks: Track[]
}
export type Range = { track: string; start: number; end: number }
type Entry = { key: string; name: string }
export type State = {
  key: string
  revision: string
  project: Project
  selection: Range
  undo: boolean
  redo: boolean
  projects: Entry[]
  versions: Entry[]
  presets: Record<string, string>
  font: string | null
  transport: { id: string; action: string; selection: Range } | null
  agent: { id: string; action: string } | null
}
export const colors = ['#62e3bc', '#b49afa', '#ffbb77', '#77bcff', '#f08fc7', '#d6db75', '#ef8583']
export const noteName = (m: number) =>
  ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][m % 12] + (Math.floor(m / 12) - 1)
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export const pad = (n: number) => String(n).padStart(2, '0')
export const bar = (p: Project) => (3840 * p.meter[0]) / p.meter[1]
export function clock(p: Project) {
  let total = 0
  const map = p.tempo
    .map(([tick, bpm], i) => {
      if (i) total += ((tick - p.tempo[i - 1][0]) * 60) / 960 / p.tempo[i - 1][1]
      return { tick, bpm, total, rate: 60 / 960 / bpm }
    })
    .reverse()
  const at = (t: number) => map.find((m) => m.tick <= t)!
  const time = (t: number) => {
    const a = at(t)
    return a.total + (t - a.tick) * a.rate
  }
  const tick = (s: number) => {
    const a = map.find((m) => m.total <= s)!
    return a.tick + (s - a.total) / a.rate
  }
  return { at, time, tick }
}
export const formatTime = (s: number) =>
  pad(Math.floor(s / 60)) + ':' + pad(Math.floor(s) % 60) + '.' + pad(Math.floor(s * 100) % 100)
export async function request(url: string, options?: RequestInit) {
  const res = await fetch('/api/' + url, options)
  if (!res.ok) {
    const text = await res.text()
    throw Error(res.headers.get('content-type')?.includes('json') ? JSON.parse(text).error : text)
  }
  return res
}
export async function post(url: string, body: unknown) {
  return (
    await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).json()
}

export class Player {
  private ctx?: AudioContext
  private sources = new Set<AudioBufferSourceNode>()
  private generation = 0
  private preview?: AudioBufferSourceNode
  private async activate() {
    this.ctx ??= new AudioContext({ sampleRate: 44100 })
    await this.ctx.resume()
    return this.ctx
  }
  async audition(instrument: string, m: number) {
    const ctx = await this.activate()
    const res = await request('audition?instrument=' + encodeURIComponent(instrument) + '&pitch=' + m)
    const data = await ctx.decodeAudioData(await res.arrayBuffer())
    this.preview?.stop()
    const source = ctx.createBufferSource()
    source.buffer = data
    source.connect(ctx.destination)
    source.start()
    this.preview = source
  }
  stop() {
    ++this.generation
    this.sources.forEach((s) => s.stop())
    this.sources.clear()
  }
  async play(
    state: State,
    from: number,
    to: number,
    loopAt: number | null,
    position: (n: number) => void,
    done: () => void,
  ) {
    this.stop()
    const gen = this.generation
    const ctx = await this.activate()
    const c = clock(state.project)
    let next = 0,
      start = from,
      anchor = 0,
      origin = from
    const sync = () => {
      if (gen !== this.generation) return
      if (anchor) {
        const s = Math.max(ctx.currentTime - anchor, 0) + c.time(origin)
        const elapsed =
          loopAt !== null && s >= c.time(to)
            ? c.time(loopAt) + ((s - c.time(to)) % (c.time(to) - c.time(loopAt)))
            : s
        position(Math.min(to, c.tick(elapsed)))
      }
      requestAnimationFrame(sync)
    }
    sync()
    while (gen === this.generation) {
      if (next - ctx.currentTime > 3) {
        await new Promise((r) => setTimeout(r, 110))
        continue
      }
      const end = Math.min(to, Math.round(c.tick(c.time(start) + (next ? 5 : 1.75))))
      const final = end === to && loopAt === null
      const res = await request(
        'preview?revision=' + state.revision + '&start=' + start + '&end=' + end + '&tail=' + (final ? 1 : 0),
      )
      const data = await ctx.decodeAudioData(await res.arrayBuffer())
      if (gen !== this.generation) return
      if (next < ctx.currentTime + 0.012) {
        anchor = next = ctx.currentTime + 0.04
        origin = start
      }
      const source = ctx.createBufferSource()
      source.buffer = data
      source.connect(ctx.destination)
      this.sources.add(source)
      source.onended = () => {
        this.sources.delete(source)
        if (final && this.generation === gen) done()
      }
      source.start(next)
      next += data.duration
      if (final) return
      start = end === to ? loopAt! : end
    }
  }
}

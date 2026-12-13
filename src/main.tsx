import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState, useMemo } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Upload,
  Download,
  Pause,
  Play,
  Square,
  Repeat2,
  SkipBack,
  Undo2,
  Redo2,
  Check,
  X,
  Trash2,
  Plus,
  FolderOpen,
  FilePlus2,
  Settings2,
  LockKeyholeOpen,
  LockKeyhole,
  CircleHelp,
  SlidersHorizontal,
  History,
  Cable,
  Save,
  Headphones,
  LoaderCircle,
  PencilLine,
  CloudOff,
  Disc3,
  ListMusic,
} from 'lucide-react'
import {
  type Track,
  type Range,
  type State,
  type Note,
  Player,
  request,
  post,
  bar,
  colors,
  clock,
  formatTime,
  pad,
} from './music'
import { Timeline, PianoRoll, instrumentIcon, tint } from './Editors'
import './style.css'

const player = new Player()
function Slider({
  title,
  value,
  min = 0,
  display,
  update,
}: {
  title: string
  value: number
  min?: number
  display: (v: number) => string
  update: (v: number) => void
}) {
  const [v, set] = useState(value)
  useEffect(() => set(value), [value])
  const pct = ((v - min) / (1 - min)) * 100
  return (
    <label className="slider">
      <span>
        {title}
        <b>{display(v)}</b>
      </span>
      <input
        aria-label={title}
        type="range"
        min={min}
        max="1"
        step=".01"
        value={v}
        style={{ background: 'linear-gradient(to right,var(--color) ' + pct + '%, #363b45 ' + pct + '%)' }}
        onChange={(e) => set(+e.target.value)}
        onPointerUp={(e) => update(+e.currentTarget.value)}
        onKeyUp={(e) => update(+e.currentTarget.value)}
      />
    </label>
  )
}
function SoundArt({ instrument }: { instrument: string }) {
  const waves = useMemo(() => {
    const seed = instrument.charCodeAt(instrument.length - 1) % 9
    return Array.from({ length: 26 }, (_, j) => {
      let path = ''
      for (let x = 0; x <= 260; x += 2) {
        const osc = Math.sin(x * 0.042 + j * 0.11 + seed) + 0.5 * Math.sin(0.072 * x - 0.09 * j + seed)
        const y =
          49 + (0.68 * j - 9) + osc * 22 * Math.sin((x * Math.PI) / 260) + Math.cos(j * 0.17 + x * 0.04) * 7
        path += (x ? 'L' : 'M') + x + ' ' + y.toFixed(2)
      }
      return <path key={j} d={path} opacity={0.2 + 0.65 * (1 - j / 26)} />
    })
  }, [instrument])
  return (
    <svg
      className="waveArt"
      viewBox="0 0 260 95"
      preserveAspectRatio="none"
      fill="none"
      stroke="currentColor"
      strokeWidth=".85"
    >
      {waves}
    </svg>
  )
}

function App() {
  const [state, setState] = useState<State>()
  const latest = useRef<State | null>(null)
  const [pos, setPos] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [online, setOnline] = useState(true)
  const [modal, show] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState('')
  const [name, setName] = useState('')
  const [format, setFormat] = useState('wav')
  const [scope, setScope] = useState('all')
  const [bpm, setBpm] = useState(96)
  const [bars, setBars] = useState(44)
  const file = useRef<HTMLInputElement>(null)
  const timer = useRef(0)
  const live = useRef({ playing, pos, loop })
  live.current = { playing, pos, loop }
  function toast(msg: string) {
    setMessage(msg)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 4000)
  }
  function fail(err: unknown) {
    toast(err instanceof Error ? err.message : String(err))
  }
  function stop(tick?: number) {
    player.stop()
    setPlaying(false)
    if (tick !== undefined) setPos(tick)
  }
  function play(start: number, end?: number, repeat = live.current.loop) {
    const s = latest.current!
    const limit = end ?? (repeat ? s.selection.end : bar(s.project) * s.project.bars)
    const begin = repeat ? s.selection.start : 0
    const at = start >= limit || start < begin ? begin : Math.round(start)
    setPlaying(true)
    setPos(at)
    const revision = s.revision
    player
      .play(s, at, limit, repeat ? begin : null, setPos, () => stop(0))
      .catch((e) => {
        if (revision === latest.current?.revision) {
          stop()
          fail(e)
        }
      })
  }
  function seek(tick: number) {
    setPos(tick)
    if (playing) play(tick)
  }
  function accept(next: Partial<State>) {
    const prev = latest.current
    const merged = { ...prev, ...next } as State
    latest.current = merged
    setState(merged)
    if (!prev) return
    if (merged.key !== prev.key) {
      stop(0)
      setLoop(false)
    } else if (merged.revision !== prev.revision) {
      const max = merged.project.bars * bar(merged.project)
      if (live.current.playing) play(live.current.pos)
      else if (live.current.pos >= max) setPos(0)
    }
    const tr = merged.transport
    if (tr && prev.transport?.id !== tr.id) {
      if (tr.action === 'play') play(tr.selection.start, tr.selection.end, false)
      else stop(0)
    }
    if (merged.agent && prev.agent?.id !== merged.agent.id) toast('AI · 已同步 ' + merged.agent.action)
  }
  useEffect(() => {
    let cancelled = false
    let timeout: number
    async function sync() {
      const prev = latest.current
      try {
        const result = await (await request('state?revision=' + (prev?.revision ?? ''))).json()
        if (cancelled) return
        setOnline(true)
        if (
          prev === latest.current &&
          (result.project ||
            result.transport?.id !== prev?.transport?.id ||
            result.agent?.id !== prev?.agent?.id ||
            JSON.stringify(prev?.selection) !== JSON.stringify(result.selection))
        )
          accept(result)
      } catch {
        setOnline(false)
      }
      if (!cancelled) timeout = window.setTimeout(sync, 550)
    }
    sync()
    return () => {
      cancelled = true
      clearTimeout(timeout)
      player.stop()
    }
  }, [])
  const queue = useRef(Promise.resolve())
  function command(action: string, params: object = {}) {
    const before = latest.current!
    queue.current = queue.current
      .then(async () => {
        if (before.key !== latest.current?.key) throw Error('工程已切换')
        const result = await post('command', { action, revision: before.revision, ...params })
        if (!result.project && result.revision !== latest.current.revision) return
        accept(result)
      })
      .catch(fail)
    return queue.current
  }
  function edit(...changes: object[]) {
    return command('edit', { changes })
  }
  function change(track: Track, fields: Partial<Track>) {
    if (Object.entries(fields).every(([key, v]) => track[key as keyof Track] === v)) return
    return edit({ op: 'track', track: track.id, fields })
  }
  function select(selection: Range) {
    if (loop && playing) stop(selection.start)
    command('select', { selection })
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        show('')
        return
      }
      if (modal || !state || (e.target as HTMLElement).matches('input,select,textarea')) return
      if (e.code === 'Space') {
        e.preventDefault()
        playing ? stop() : play(pos)
      }
      if (e.code === 'Home') {
        e.preventDefault()
        seek(0)
      }
      if (e.ctrlKey || e.metaKey) {
        if (e.code === 'KeyZ') {
          e.preventDefault()
          command(e.shiftKey ? 'redo' : 'undo')
        }
        if (e.code === 'KeyY') {
          e.preventDefault()
          command('redo')
        }
        if (e.code === 'KeyS') {
          e.preventDefault()
          toast('所有修改均已保存到本地工程')
        }
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const times = useMemo(() => (state ? clock(state.project) : null), [state?.project])
  if (!state || !times)
    return (
      <div className="loading">
        <img src="/mark.svg" />
        {online ? '正在打开工程…' : '无法连接本地音乐服务，请启动 server.py'}
      </div>
    )
  const { project: p, selection: r, presets } = state
  const idx = p.tracks.findIndex((t) => t.id === r.track)
  const track = p.tracks[idx]
  const Icon = instrumentIcon(track.instrument)
  const unit = bar(p)
  const current = Math.min(p.bars - 1, Math.floor(pos / unit))
  const duration = times.time(p.bars * unit)
  const audition = (m: number) => player.audition(track.instrument, m).catch(fail)
  function replace(notes: Note[]) {
    if (!track.locked) edit({ op: 'replace', track: track.id, notes })
  }
  function dialog(type: string, text = '') {
    setName(text)
    show(type)
    setBpm(p.tempo[0][1])
    setBars(p.bars)
  }
  async function load(data: File) {
    try {
      stop()
      setBusy('正在读取 MIDI')
      const res = await request(
        'midi?revision=' +
          state!.revision +
          '&name=' +
          encodeURIComponent(data.name.replace(/\.midi?$/i, '')),
        { method: 'POST', body: data },
      )
      accept(await res.json())
      toast('已导入为新工程')
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
    }
  }
  async function download() {
    show('')
    setBusy('正在生成 ' + format.toUpperCase())
    try {
      const payload = {
        revision: state!.revision,
        format,
        ...(format !== 'mid' && scope === 'range' ? { start: r.start, end: r.end } : {}),
        ...(format !== 'mid' && scope === 'track' ? { stem: r.track } : {}),
      }
      const res = await post('export', payload)
      const link = document.createElement('a')
      link.href = res.url
      link.download =
        p.name + (format !== 'mid' && scope === 'track' ? ' - ' + track.name : '') + '.' + format
      link.click()
      toast('导出完成 · ' + link.download)
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
    }
  }
  function submit() {
    if (modal === 'add') {
      const id = crypto.randomUUID().slice(0, 12)
      edit({ op: 'add', fields: { id, name, instrument: 'piano' } }).then(() => {
        if (latest.current!.project.tracks.some((t) => t.id === id)) select({ ...r, track: id })
      })
    }
    if (modal === 'new' || modal === 'snapshot') command(modal, { name })
    if (modal === 'rename') change(track, { name })
    if (modal === 'settings') {
      const tempo = p.tempo.map(([t, v]) => [t, Math.round(((v * bpm) / p.tempo[0][1]) * 1000) / 1000])
      edit({ op: 'project', fields: { name, tempo, bars } })
    }
    if (modal === 'remove') edit({ op: 'remove', track: track.id })
    if (modal === 'export') download()
    show('')
  }
  const titles: Record<string, string> = {
    projects: '本地工程',
    add: '添加音轨',
    new: '新建工程',
    settings: '工程设置',
    rename: '重命名音轨',
    remove: '删除音轨',
    export: '导出作品',
    snapshot: '保存版本',
    versions: '版本对比',
    help: '操作指南',
  }
  return (
    <main style={tint(colors[idx % colors.length])}>
      <header>
        <div className="brand">
          <img src="/mark.svg" />
          <div>
            Astraeon<small>MUSIC STUDIO</small>
          </div>
        </div>
        <div className="divider" />
        <button className="projectButton" onClick={() => dialog('projects')} title="打开或新建工程">
          <strong>{p.name}</strong>
          <ChevronDown />
        </button>
        <button title="工程设置" onClick={() => dialog('settings', p.name)}>
          <Settings2 />
        </button>
        <div className="transport">
          <button title="回到开头" onClick={() => seek(0)}>
            <SkipBack fill="currentColor" />
          </button>
          <button className="play" title="播放 / 暂停 (空格)" onClick={() => (playing ? stop() : play(pos))}>
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <button title="停止" onClick={() => stop(loop ? r.start : 0)}>
            <Square fill="currentColor" />
          </button>
          <button
            title="循环选区"
            className={loop ? 'active' : ''}
            onClick={() => {
              setLoop(!loop)
              if (playing) play(pos, undefined, !loop)
            }}
          >
            <Repeat2 />
          </button>
          <div className="time">
            <strong>{formatTime(times.time(pos))}</strong>
            <span>
              {pad(current + 1)} . {pad(Math.floor((pos % unit) / (unit / p.meter[0])) + 1)} 小节
            </span>
          </div>
          <button className="bpm" onClick={() => dialog('settings', p.name)} title="工程速度与拍号">
            <strong>{Math.round(times.at(pos).bpm * 10) / 10}</strong>
            <span>BPM</span>
            <em>{p.meter.join('/')}</em>
          </button>
        </div>
        <div className="rightBtns">
          <button disabled={!state.undo} title="撤销 Ctrl+Z" onClick={() => command('undo')}>
            <Undo2 />
          </button>
          <button disabled={!state.redo} title="重做 Ctrl+Y" onClick={() => command('redo')}>
            <Redo2 />
          </button>
          <div className="divider" />
          <input
            hidden
            ref={file}
            type="file"
            accept=".mid,.midi"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) load(f)
              e.target.value = ''
            }}
          />
          <button className="outline" onClick={() => file.current!.click()} title="导入 MIDI">
            <Upload />
            导入
          </button>
          <button className="primary" onClick={() => dialog('export')} disabled={!!busy}>
            <Download />
            导出
          </button>
        </div>
      </header>
      <div className="workspace">
        <article key={state.key}>
          <Timeline
            project={p}
            pos={pos}
            track={track}
            playing={playing}
            seek={seek}
            range={r}
            select={select}
            presets={presets}
            change={change}
            add={() => dialog('add', '新音轨 ' + (p.tracks.length + 1))}
            loop={loop}
          />
          <PianoRoll
            project={p}
            track={track}
            range={r}
            pos={pos}
            seek={seek}
            playing={playing}
            replace={replace}
            audition={audition}
          />
        </article>
        <aside className="scroll">
          <div className="toolstrip">
            <SlidersHorizontal size={16} />
            音轨检查器
            <div className="spacer" />
            <button
              title={track.locked ? '解锁音符' : '锁定音符'}
              className={track.locked ? 'active' : ''}
              onClick={() => change(track, { locked: !track.locked })}
            >
              {track.locked ? <LockKeyhole /> : <LockKeyholeOpen />}
            </button>
            <button
              title="删除音轨"
              disabled={p.tracks.length === 1 || track.locked}
              onClick={() => dialog('remove')}
            >
              <Trash2 />
            </button>
          </div>
          <div className="inspector">
            <div className="instName">
              <b className="instIcon">
                <Icon size={20} />
              </b>
              <strong>{track.name}</strong>
              <button title="重命名" onClick={() => dialog('rename', track.name)}>
                <PencilLine />
              </button>
            </div>
            <div className="synth">
              <SoundArt instrument={track.instrument} />
              <small>{track.instrument.startsWith('sf:') ? 'SOUNDFONT  /  SF2' : 'ASTRA  /  SYNTH'}</small>
              <button title="试听音色" onClick={() => audition(track.instrument === 'drums' ? 38 : 60)}>
                <Headphones />
              </button>
            </div>
            <label className="choose">
              <select
                aria-label="音色"
                value={track.instrument}
                onChange={(e) => change(track, { instrument: e.target.value })}
              >
                {['内置合成器', state.font].map(
                  (k, i) =>
                    k && (
                      <optgroup label={k} key={k}>
                        {Object.entries(presets)
                          .filter(([id]) => id.startsWith('sf:') === !!i)
                          .map(([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                      </optgroup>
                    ),
                )}
              </select>
              <ChevronDown size={15} />
            </label>
            <div className="sliders">
              <Slider
                title="音量"
                value={track.volume}
                display={(v) => (v === 0 ? '−∞ dB' : (20 * Math.log10(v)).toFixed(1) + ' dB')}
                update={(volume) => change(track, { volume })}
              />
              <Slider
                title="声像"
                min={-1}
                value={track.pan}
                display={(v) => (v === 0 ? '居中' : (v > 0 ? 'R ' : 'L ') + Math.round(Math.abs(v * 100)))}
                update={(pan) => change(track, { pan })}
              />
              <Slider
                title="混响"
                value={track.reverb}
                display={(v) => Math.round(v * 100) + '%'}
                update={(reverb) => change(track, { reverb })}
              />
            </div>
          </div>
          <div className="sideBlock">
            <strong>
              <History size={16} />
              版本管理
              <button
                title="保存当前版本"
                onClick={() => dialog('snapshot', '方案 ' + (state.versions.length + 1))}
              >
                <Plus />
              </button>
            </strong>
            {state.versions.length ? (
              <>
                {state.versions.slice(0, 2).map((v) => (
                  <button className="version" key={v.key} onClick={() => command('restore', { key: v.key })}>
                    <Disc3 />
                    {v.name}
                    <ChevronRight />
                  </button>
                ))}
                <button className="textBtn" onClick={() => dialog('versions')}>
                  全部版本 · {state.versions.length}
                </button>
              </>
            ) : (
              <button className="saveVersion" onClick={() => dialog('snapshot', '方案 1')}>
                <Save />
                保存当前版本
              </button>
            )}
          </div>
          <div className="sideBlock ai">
            <strong>
              <Cable size={17} />
              AI 协作 <span className="live">MCP</span>
            </strong>
            <div>
              共享选区{' '}
              <span>
                第 {Math.floor(r.start / unit) + 1}–{Math.ceil(r.end / unit)} 小节
              </span>
            </div>
            <div>
              选区音符 <span>{track.notes.filter((n) => n[0] >= r.start && n[0] < r.end).length} 个</span>
            </div>
            <button className="textBtn" onClick={() => dialog('help')}>
              查看操作指南 <ChevronRight />
            </button>
          </div>
        </aside>
      </div>
      <footer>
        <span className={'online ' + (!online ? 'offline' : '')}>
          <i />
          {online ? '本地引擎就绪' : '连接中断'}
        </span>
        <div className="divider" />
        <span>44.1 kHz</span>
        <span>立体声</span>
        <div className="divider" />
        <span>
          {p.bars} 小节 · {formatTime(duration).slice(0, 5)}
        </span>
        <div className="spacer" />
        {busy ? (
          <span>
            <LoaderCircle className="spin" />
            {busy}
          </span>
        ) : online ? (
          <span>
            <Check />
            已自动保存
          </span>
        ) : (
          <CloudOff />
        )}
        <button title="操作指南" onClick={() => dialog('help')}>
          <CircleHelp />
        </button>
      </footer>
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
      {modal && (
        <div
          className="backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) show('')
          }}
        >
          <dialog open>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                submit()
              }}
            >
              <h2>
                {titles[modal]}
                <button type="button" onClick={() => show('')}>
                  <X />
                </button>
              </h2>
              {['add', 'new', 'rename', 'settings', 'snapshot'].includes(modal) && (
                <label>
                  名称
                  <input
                    autoFocus
                    required
                    maxLength={96}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              )}
              {modal === 'settings' && (
                <>
                  <label>
                    起始速度 BPM
                    <input
                      type="number"
                      step="any"
                      required
                      min={10}
                      max={500}
                      value={bpm}
                      onChange={(e) => setBpm(+e.target.value)}
                    />
                  </label>
                  <label>
                    小节数
                    <input
                      type="number"
                      required
                      min={1}
                      max={4096}
                      value={bars}
                      onChange={(e) => setBars(+e.target.value)}
                    />
                  </label>
                  <p>
                    拍号 {p.meter.join('/')} · 共 {p.tempo.length}{' '}
                    个速度点。调整起始速度会按比例改变整首曲子的速度。
                  </p>
                </>
              )}
              {modal === 'projects' && (
                <>
                  <div className="choices">
                    <button type="button" onClick={() => dialog('new', '未命名工程')}>
                      <FilePlus2 />
                      新建工程
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        command('demo')
                        show('')
                      }}
                    >
                      <ListMusic />
                      载入示例副本
                    </button>
                  </div>
                  {state.projects.map((v) => (
                    <button
                      type="button"
                      key={v.key}
                      className="listBtn"
                      onClick={() => {
                        if (v.key !== state.key) command('open', { key: v.key })
                        show('')
                      }}
                    >
                      <FolderOpen />
                      {v.name}
                      {v.key === state.key && <Check />}
                    </button>
                  ))}
                </>
              )}
              {modal === 'versions' && (
                <>
                  <p>选择版本加载到当前工程，可按 Ctrl + Z 还原。</p>
                  {state.versions.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      className="listBtn"
                      onClick={() => {
                        command('restore', { key: v.key })
                        show('')
                      }}
                    >
                      <History />
                      {v.name}
                    </button>
                  ))}
                </>
              )}
              {modal === 'remove' && (
                <p>
                  删除「{track.name}」和其中的 {track.notes.length} 个音符？
                </p>
              )}
              {modal === 'export' && (
                <>
                  <div className="choices">
                    {['wav', 'mp3', 'mid'].map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        className={format === fmt ? 'active' : ''}
                        onClick={() => setFormat(fmt)}
                      >
                        {fmt === 'mid' ? 'MIDI' : fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  {format !== 'mid' ? (
                    <label>
                      导出范围
                      <select value={scope} onChange={(e) => setScope(e.target.value)}>
                        <option value="all">完整混音</option>
                        <option value="range">当前选区混音</option>
                        <option value="track">分轨 · {track.name}</option>
                      </select>
                    </label>
                  ) : (
                    <p>导出完整多轨 MIDI，保留音符、速度变化和段落标记。</p>
                  )}
                  <p>
                    {format === 'mp3'
                      ? '320 kbps · 立体声'
                      : format === 'wav'
                        ? '44.1 kHz · 16 bit · 立体声'
                        : '960 PPQ · Type 1'}
                  </p>
                </>
              )}
              {modal === 'help' && (
                <>
                  <h3>编曲与试听</h3>
                  <p>
                    点击轨道选择声部，拖动上方标尺选取小节。空格播放或暂停，Home
                    回到开头。开启循环后重复选区。
                  </p>
                  <h3>钢琴卷帘</h3>
                  <p>
                    双击空白处添加音符，拖动音符末端调整时值，右键删除。在力度区上下拖动调整力度。Ctrl + Z
                    撤销，Ctrl + Y 重做。
                  </p>
                  <h3>AI 协作</h3>
                  <p>
                    用本地 MCP 客户端启动项目内的 agent.py。AI
                    可以获取当前选区、修改声部、生成试听和导出文件。锁定的音轨禁止修改音符。
                  </p>
                  <p>工程保存在 data/projects。点击版本名可加载快照，随时可撤销。</p>
                </>
              )}
              {!['projects', 'versions', 'help'].includes(modal) && (
                <div className="actions">
                  <button type="button" onClick={() => show('')}>
                    取消
                  </button>
                  <button className="primary" type="submit">
                    {modal === 'export' ? '开始导出' : modal === 'remove' ? '删除' : '确认'}
                  </button>
                </div>
              )}
            </form>
          </dialog>
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

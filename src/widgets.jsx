import React, { useEffect, useRef } from 'react'
import {
  ArrowDownToLine, Box, ChevronDown, ChevronLeft, ChevronRight, Crosshair, Eye, EyeOff,
  Layers3, Pause, Play, Scan, X,
} from 'lucide-react'
import { PALETTES } from './Viewport'

export function IconButton({ icon: Icon, label, onClick, active, disabled, className = '', size = 17 }) {
  return <button type="button" title={label} aria-label={label} disabled={disabled}
    aria-pressed={active} className={`icon-button ${active ? 'active' : ''} ${className}`} onClick={onClick}>
    <Icon size={size} strokeWidth={1.8} />
  </button>
}

export function Dropdown({ label, value, onChange, children, disabled, className = '' }) {
  return <span className={`select-wrap ${className}`}>
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
      {children}
    </select><ChevronDown size={14} aria-hidden="true" />
  </span>
}

export function Toggle({ label, checked, onChange }) {
  return <button type="button" className="toggle-row" role="switch" aria-label={label} aria-checked={checked}
    onClick={() => onChange(!checked)}><span>{label}</span><span className={`switch ${checked ? 'checked' : ''}`} /></button>
}

export function Value({ value, precision = 2 }) {
  return Number.isFinite(value) ? new Intl.NumberFormat('en-US', {
    maximumFractionDigits: precision, useGrouping: false,
  }).format(value) : '—'
}

export function Gradient({ palette, vertical = false }) {
  const stops = PALETTES[palette].stops
  return <div className={`gradient ${vertical ? 'gradient-vertical' : ''}`} style={{
    background: `linear-gradient(${vertical ? 'to top' : 'to right'}, ${stops.join(',')})`,
  }} aria-hidden="true" />
}

export function Legend({ field, component, range, palette, available }) {
  if (!field || !available) return null
  return <div className="legend">
    <strong>{field.label}{field.components > 1 && component === -1 ? '模量' : ''}</strong>
    {field.unit && <span className="legend-unit">{field.unit}</span>}
    <div className="legend-scale">
      <Gradient palette={palette} vertical />
      <div className="legend-ticks">
        {[1, .75, .5, .25, 0].map(ratio =>
          <span key={ratio}><Value value={range[0] + (range[1] - range[0]) * ratio} /></span>)}
      </div>
    </div>
  </div>
}

export function AxisMarker() {
  return <svg className="axis-marker" viewBox="0 0 65 64" aria-hidden="true">
    <circle cx="31" cy="38" r="3" fill="#526d87"/>
    <path d="M31 38 53 47M49 44 53 47 48 48" fill="none" stroke="#c96b59" strokeWidth="1.5"/>
    <path d="M31 38 14 49M18 45 14 49 19 49" fill="none" stroke="#438f7b" strokeWidth="1.5"/>
    <path d="M31 38V13M28 17 31 13 34 17" fill="none" stroke="#4f78b2" strokeWidth="1.5"/>
    <g fontSize="9" fontWeight="700" fontFamily="system-ui"><text x="56" y="53" fill="#a45144">X</text>
      <text x="5" y="56" fill="#32745f">Y</text><text x="28" y="10" fill="#42699e">Z</text></g>
  </svg>
}

export function Timeline({ manifest, step, stageIndex, move, playing, setPlaying, speed, setSpeed }) {
  const stages = manifest.steps
  return <section className="timeline panel" aria-label="阶段时间轴">
    <div className="timeline-top">
      <div className="timeline-title"><Layers3 size={18} /><strong>{manifest.sequenceLabel || '结果序列'}</strong>
        <span>{stages.length} 步</span></div>
      <span className="stage-current"><i />{step.id} · {step.label}</span>
    </div>
    <div className="timeline-body">
      <div className="player">
        <IconButton icon={ChevronLeft} label="上一步" disabled={stageIndex === 0} onClick={() => move(stageIndex - 1)} />
        <IconButton className="play-button" icon={playing ? Pause : Play} label={playing ? '暂停' : '播放'}
          onClick={() => setPlaying(!playing)} disabled={stages.length < 2} />
        <IconButton icon={ChevronRight} label="下一步" disabled={stageIndex === stages.length - 1} onClick={() => move(stageIndex + 1)} />
      </div>
      <div className="stage-scroll">
        <div className="stage-steps" style={{ '--stage-count': stages.length }}>
          {stages.map((stage, i) => <button key={stage.id} className={`stage-step ${i === stageIndex ? 'chosen' : ''} ${i < stageIndex ? 'past' : ''}`}
            title={stage.label} aria-label={`切到 ${stage.id} ${stage.label}`} aria-current={i === stageIndex ? 'step' : undefined}
            onClick={() => move(i)}><i /><strong>{stage.id}</strong>
            <span>{i === 0 || i === stages.length - 1 || i === stageIndex ? stage.label
              : stage.time != null ? [stage.time, manifest.timeUnit].filter(value => value != null && value !== '').join(' ') : ''}</span>
          </button>)}
        </div>
      </div>
      <Dropdown label="播放速度" className="speed-select" value={speed} onChange={setSpeed}>
        <option value="0.5">0.5×</option><option value="1">1×</option><option value="2">2×</option>
      </Dropdown>
    </div>
  </section>
}

export function ObjectTree({ manifest, step, hidden, active, select, toggle, isolate, reset, query }) {
  const shown = manifest.parts.filter(part => part.label.toLowerCase().includes(query.toLowerCase()))
  const available = new Set(step.parts.map(part => part.id))
  return <>
    <div className="section-overline"><span>模型对象</span><button type="button" onClick={reset}>显示全部</button></div>
    <div className="part-list">
      {shown.map(part => {
        const exists = available.has(part.id)
        const isHidden = hidden.includes(part.id)
        const state = { inactive: '未激活', removed: '已移除' }[step.status?.[part.id]]
        return <div key={part.id} className={`object-row ${active === part.id ? 'selected' : ''} ${!exists ? 'unavailable' : ''}`}>
          <button type="button" className="object-main" onClick={() => select(part.id)} title={part.label}>
            <span className="object-icon" style={{ '--part-color': part.color }}><Box size={15} strokeWidth={1.8} /></span>
            <span>{part.label}{(state || !exists) && <small>{state || '当前阶段无数据'}</small>}</span>
          </button>
          <IconButton icon={Scan} label={`隔离 ${part.label}`} onClick={() => isolate(part.id)} disabled={!exists} size={14}
            className="isolate-button" />
          <IconButton icon={isHidden ? EyeOff : Eye} label={`${isHidden ? '显示' : '隐藏'} ${part.label}`}
            onClick={() => toggle(part.id)} disabled={!exists} size={16} />
        </div>
      })}
      {!shown.length && <div className="empty-inline">没有匹配的对象</div>}
    </div>
  </>
}

export function Chart({ data, unit, timeUnit }) {
  const points = data.filter(item => item.valid)
  if (!points.length) return <div className="empty-inline">此位置在各阶段均无有效结果</div>
  const timed = data.every((item, i) => Number.isFinite(item.time) && (i === 0 || item.time >= data[i - 1].time))
  const times = data.map((item, i) => timed ? item.time : i)
  const minX = times[0]
  const maxX = times.at(-1)
  const raw = points.map(item => item.value)
  let low = Math.min(...raw), high = Math.max(...raw)
  if (low === high) { const pad = Math.max(.1, Math.abs(low) * .1); low -= pad; high += pad }
  const x = i => 54 + 496 * (maxX === minX ? .5 : (times[i] - minX) / (maxX - minX))
  const y = value => 129 - 104 * (value - low) / (high - low)
  const path = data.map((row, i) => row.valid ? `${data[i - 1]?.valid ? 'L' : 'M'}${x(i)},${y(row.value)}` : '').join(' ')
  return <svg className="history-chart" viewBox="0 0 575 166" role="img" aria-label="Result across stages">
    <g fontFamily="system-ui" fontSize="10" fill="#64788e">
      <text x="54" y="14">{unit ? `Value (${unit})` : 'Value'}</text>
      {[0, .25, .5, .75, 1].map(ratio => {
        const value = low + (high - low) * ratio
        return <g key={ratio}><line x1="54" x2="550" y1={y(value)} y2={y(value)} stroke="#dce6ee" />
          <text x="48" y={y(value) + 3} textAnchor="end"><Value value={value} /></text></g>
      })}
      {data.map((row, i) => (i === 0 || i === data.length - 1 || data.length <= 9 || i % 2 === 0)
        && <text key={row.stage} x={x(i)} y="148" textAnchor="middle">{timed ? row.time : row.stage}</text>)}
      <text x="300" y="165" textAnchor="middle">{timed ? (timeUnit ? `Time (${timeUnit})` : 'Time') : 'Stage'}</text>
    </g>
    <path d={path} fill="none" stroke="#168776" strokeWidth="2.5" />
    {data.map((row, i) => row.valid && <circle key={row.stage} cx={x(i)} cy={y(row.value)} r="3.5" fill="#168776" stroke="white">
      <title>{row.stage}: {row.value} {unit}</title></circle>)}
  </svg>
}

export function Modal({ title, children, onClose }) {
  const ref = useRef(null)
  useEffect(() => {
    const before = document.activeElement
    ref.current.showModal()
    return () => before?.focus()
  }, [])
  return <dialog ref={ref} className="modal" onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === ref.current) onClose() }}>
    <div className="modal-inner">
      <div className="modal-heading"><h2>{title}</h2><IconButton icon={X} label="关闭" onClick={onClose} /></div>
      {children}
    </div>
  </dialog>
}

export function ProbeCard({ result, field, manifest, onHistory, exportProbe }) {
  return <div className="probe-result">
    <div className="probe-label"><Crosshair size={15} />{result.valid ? result.method : '探针结果'}</div>
    {result.valid ? <>
      <div className="probe-number"><Value value={result.value} precision={5} /> <small>{result.unit ?? field?.unit}</small></div>
      <p>{result.stage} · {manifest.parts.find(part => part.id === result.part)?.label || result.part} · {result.fieldLabel || field?.label}</p>
    </> : <p>{result.reason}</p>}
    <div className="probe-actions"><button className="small-button" type="button" onClick={onHistory}>阶段曲线</button>
      <IconButton icon={ArrowDownToLine} label="导出探针 CSV" onClick={exportProbe} disabled={!result.valid} /></div>
  </div>
}

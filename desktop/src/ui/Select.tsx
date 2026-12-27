import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconCheck, IconDown } from './icons'
import { modelName } from './ModelPicker'

type PopBox = { left: number; top?: number; bottom?: number; width: number; maxH: number; up: boolean }

function usePopupMenu(open: boolean, setOpen: (v: boolean) => void, minWidth = 0, align: 'left' | 'right' = 'left') {
  const [box, setBox] = useState<PopBox | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  const measure = () => {
    const el = btnRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const width = Math.min(Math.max(r.width, minWidth), window.innerWidth - 16)
    const desiredLeft = align === 'right' ? r.right - width : r.left
    const left = Math.max(8, Math.min(desiredLeft, window.innerWidth - width - 8))
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = below < 220 && above > below
    setBox({
      left,
      top: up ? undefined : r.bottom + 6,
      bottom: up ? window.innerHeight - r.top + 6 : undefined,
      width,
      maxH: Math.max(96, Math.min(320, up ? above : below)),
      up,
    })
  }

  useLayoutEffect(() => {
    if (open) measure()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null
      if (btnRef.current?.contains(t) || popRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        btnRef.current?.focus()
      }
    }
    const scroller = btnRef.current?.closest('.sheetcard, .page, .pagebody')
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', measure)
    scroller?.addEventListener('scroll', measure)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', measure)
      scroller?.removeEventListener('scroll', measure)
    }
  }, [open, setOpen])

  return { box, btnRef, popRef }
}

export function ModelSelect({
  value,
  models,
  onChange,
  placeholder = 'Test the connection to pick from a list',
  unsetLabel = 'Pick a model',
  defaultOption,
  allowCustom = true,
}: {
  value: string
  models?: string[]
  onChange: (m: string) => void
  placeholder?: string
  unsetLabel?: string
  defaultOption?: { label: string; hint?: string }
  allowCustom?: boolean
}) {
  const list = (models ?? []).filter(Boolean)
  const hasList = list.length > 0
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const { box, btnRef, popRef } = usePopupMenu(open, setOpen, 280)

  const q = query.trim().toLowerCase()
  const filtered = q ? list.filter((m) => m.toLowerCase().includes(q) || modelName(m).toLowerCase().includes(q)) : list
  const capped = filtered.slice(0, 120)
  const customTrim = query.trim()
  const showDefault = !!defaultOption && (!q || defaultOption.label.toLowerCase().includes(q) || (defaultOption.hint ?? '').toLowerCase().includes(q))
  const showCustom = allowCustom && customTrim.length > 0 && !list.includes(customTrim)
  const choices: string[] = [
    ...(showDefault ? [''] : []),
    ...capped,
    ...(showCustom ? [customTrim] : []),
  ]

  useEffect(() => {
    if (!hasList) setOpen(false)
  }, [hasList])

  useLayoutEffect(() => {
    if (!open) return
    setQuery('')
    const idx = value ? list.indexOf(value) + (defaultOption ? 1 : 0) : 0
    setActive(Math.max(0, idx))
    requestAnimationFrame(() => searchRef.current?.focus())
  }, [open, hasList])

  if (!hasList) {
    return <input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  }

  const pick = (m: string) => {
    onChange(m)
    setOpen(false)
    btnRef.current?.focus()
  }
  const pretty = value ? modelName(value) : ''

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className={`combopick${open ? ' open' : ''}${value ? '' : ' unset'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span>
          {value ? (
            <>
              <b>{pretty}</b>
              {pretty !== value && <small>{value}</small>}
            </>
          ) : (
            unsetLabel
          )}
        </span>
        <IconDown />
      </button>
      {open && box && createPortal(
        <div
          ref={popRef}
          className={`modelpop${box.up ? ' up' : ''}`}
          role="listbox"
          style={{ left: box.left, top: box.top, bottom: box.bottom, width: box.width, maxHeight: box.maxH }}
        >
          <input
            ref={searchRef}
            className="modelfind"
            placeholder={
              list.length > 8
                ? `Search ${list.length} models${allowCustom ? ' or type custom id' : ''}`
                : allowCustom
                  ? 'Filter or type custom id'
                  : 'Filter models'
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (!choices.length) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((i) => (i + 1) % choices.length)
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((i) => (i - 1 + choices.length) % choices.length)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                pick(choices[Math.min(active, choices.length - 1)])
              }
            }}
          />
          <div className="modellist">
            {showDefault && (
              <button
                type="button"
                role="option"
                aria-selected={!value}
                className={`item modelrow${active === 0 ? ' on' : ''}`}
                onMouseEnter={() => setActive(0)}
                onClick={() => pick('')}
              >
                <span className="grow">{defaultOption!.label}</span>
                {defaultOption!.hint && <span className="now">{defaultOption!.hint}</span>}
                {!value && <span className="checkicon"><IconCheck /></span>}
              </button>
            )}
            {capped.map((m, idx) => {
              const i = idx + (showDefault ? 1 : 0)
              const name = modelName(m)
              const selected = m === value
              return (
                <button
                  type="button"
                  key={m}
                  role="option"
                  aria-selected={selected}
                  className={`item modelrow${active === i ? ' on' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(m)}
                >
                  <span className="grow">{name}</span>
                  {name !== m && <code>{m}</code>}
                  {selected && <span className="checkicon"><IconCheck /></span>}
                </button>
              )
            })}
            {showCustom && (
              <button
                type="button"
                role="option"
                aria-selected={value === customTrim}
                className={`item modelrow${active === (showDefault ? 1 : 0) + capped.length ? ' on' : ''}`}
                onMouseEnter={() => setActive((showDefault ? 1 : 0) + capped.length)}
                onClick={() => pick(customTrim)}
              >
                <span className="grow">Use "{customTrim}"</span>
                <code>custom</code>
              </button>
            )}
            {!choices.length && <div className="menunote">No matching models</div>}
          </div>
          {filtered.length > capped.length && (
            <div className="modelmeta">Showing {capped.length} of {filtered.length} — type to narrow</div>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}

export function ChoiceSelect({
  value,
  options,
  onChange,
  placeholder = 'Choose…',
  ariaLabel,
  variant = 'compact',
  displayValue,
  minWidth,
  align = 'left',
  disabled = false,
}: {
  value: string
  options: { value: string; label: string; note?: string }[]
  onChange: (v: string) => void
  placeholder?: string
  ariaLabel?: string
  variant?: 'default' | 'compact' | 'chip'
  displayValue?: string
  minWidth?: number
  align?: 'left' | 'right'
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const { box, btnRef, popRef } = usePopupMenu(open, setOpen, minWidth ?? (variant === 'chip' ? 180 : 160), align)
  const selected = options.find((o) => o.value === value)
  const label = displayValue ?? selected?.label ?? placeholder

  useLayoutEffect(() => {
    if (!open) return
    const idx = options.findIndex((o) => o.value === value)
    setActive(Math.max(0, idx))
  }, [open, options, value])

  const pick = (v: string) => {
    onChange(v)
    setOpen(false)
    btnRef.current?.focus()
  }

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className={`combopick ${variant}${open ? ' open' : ''}${!selected && !displayValue ? ' unset' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open || !options.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((i) => (i + 1) % options.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => (i - 1 + options.length) % options.length)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            pick(options[Math.min(active, options.length - 1)].value)
          }
        }}
      >
        <span>{label}</span>
        <IconDown />
      </button>
      {open && box && createPortal(
        <div
          ref={popRef}
          className={`modelpop${box.up ? ' up' : ''}`}
          role="listbox"
          style={{ left: box.left, top: box.top, bottom: box.bottom, width: box.width, maxHeight: box.maxH }}
        >
          <div className="modellist">
            {options.map((o, i) => {
              const on = o.value === value
              return (
                <button
                  type="button"
                  key={o.value}
                  role="option"
                  aria-selected={on}
                  className={`item modelrow${active === i ? ' on' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(o.value)}
                >
                  <span className="grow">{o.label}</span>
                  {o.note && <span className="now">{o.note}</span>}
                  {on && <span className="checkicon"><IconCheck /></span>}
                </button>
              )
            })}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

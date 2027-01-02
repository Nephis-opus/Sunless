import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { AccessProvider, AccessStatus } from '../../shared/types'
import { desk, reason } from '../lib/desk'
import { Toggle } from '../ui/bits'
import { IconBack, IconCheck, IconCopy, IconForward, IconPlay, IconReload, IconStop } from '../ui/icons'
import tungtungImg from '../assets/tungtung.png'

const GLOBE_LAND_B64 =
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPcBAOD/HwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACA//+P//f/LwgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD4/v/4/////wcAAAAEAPABAAAAfAAAAAAAAAAAAAAAAAAAAADg9w/4/////wEAAP4AAAAAAAAA+AAAAAAAAAAAAAAAAAAAAIAG+Of//////wAAAHwGAAAAAAAAAAMAAAAAAAAAAAAAAACABwAc/4P//////wAAADAAAAAAQAAAAD4AAAAAAAAAAAAAAAAAfMbDcQAA/v///wAAAAAAAADABwAA//8HAMAPAAAAAAAAAABgAAAAAAAA/P///wAAAAAAAABwAADg//8AAAAAAAAAAAAAAADwG457dwcA8P//HwAAAAAAAAAYAAD///9/eAAAAAAAAAAAAAD4/g0H/w8A8P//PwAAAAAAAAAOgOv/////fwD/AAAAAAA/AAAA/B84/v8A8P//LwAAAAD4AAAA4PP//////////wAAAOD///H/+D/3cPgDoP//DwAAAID/BwAAx/v/////////P4AA/P///////////////////////w8AAOcBAAgAAAAAAAAAAAAAgP///////////////////////wcAACYAAAQAAAAAAAAAAAAAgf///////////////////////wMM8AAAAAAAAAAAAAAAAAAAIID/////////e+wPwH8AgA8AAP/5z/////////////////8/ANH///////9/AIALgD8AAAAAwH/+//////////////////9/APj///////8fADwAAD8AAAAA8D/+//////////////////sPAPC/+f////8fAPwAADgAAAAA8D/+////////////////D/wBAMCfAP////8PAPwYAAAAAAAA8H/4//////////////9/DgcAAAAcAOD///8/APw/AAAAAAAQAB7w//////////////8BgAMAAAACAMD/////Afh/AAAAAAA4gBz+/////////////38A4AMAAMAAAMD/////B/z/AAAAAABwwAb+/////////////x8A8AEAAAAAAAD/////P///AwAAAADmgOH//////////////z8A4AAAAAAAAAD+////P/7/BwAAAAD28P////////////////8D4AAAAAAAAAD8////f/7/BwAAAADz+f////////////////8HIAAAAAAAAAD6////////BAAAAABw/v////////////////8EAAAAAAAAAADo//////8jHgAAAACA//////////////////8MAAAAAAAAAADQ//////8OPgAAAADw//////////////////8AAAAAAAAAAADg//////+PIAAAAADA////v////////////38EAAAAAAAAAADg////////AAAAAACA//v/zD/8/////////z8AAAAAAAAAAADg//////8bAAAAAACA//N/gD///////////x8GAAAAAAAAAADw//////8AAAAAAAD+B8c/AD/+/////////wcPAAAAAAAAAADg//////8AAAAAAAD+gx4/DH74/////////wABAAAAAAAAAADg/////x8AAAAAAAD+gbCn///8////////fQABAAAAAAAAAADg/////w8AAAAAAAD/gCDn///4//////9/MgADAAAAAAAAAADA/////w8AAAAAAAD+AADm/3/4//////8/cIABAAAAAAAAAADA/////wcAAAAAAAA44AHC///5////////4+ABAAAAAAAAAACA/////wcAAAAAAACI/wEA4P//////////4OgAAAAAAAAAAAAA/////wMAAAAAAAD4/wAA4P//////////ADYAAAAAAAAAAAAA/P///wEAAAAAAAD+/wEA8P//////////AQcAAAAAAAAAAAAA+P//fwAAAAAAAAD//w8P8P//////////AQEAAAAAAAAAAAAAyP//fwAAAAAAAAD//3//////////////AQAAAAAAAAAAAAAA0P+PYQAAAAAAAAD//////z//////////AwAAAAAAAAAAAAAAoP8HwAAAAAAAAMD/////83/+////////AQAAAAAAAAAAAAAAIP8DwAAAAAAAAOD/////5//I////////AAAAAAAAAAAAAAAAQP4DgAAAAAAAAPD/////z/+A////////AAAAAAAAAAAAAAAAAPwDAAIAAAAAAPD/////z/8ZwP////9/AQAAAAAAAAAAAAAAAPgDQAAAAAAAAPj/////j/9/gP////8fAQAAAAAAAAAAAAAAAPADEAMAAAAAAPz/////v///AP9//P8DAAAAAAAAAAAAAAAAAPADAwwAAAAAAPj/////P/9/APw//B8AAAAAAAAAAAAIAAAAAPCHA8AAAAAAAPj/////P/4/APwP+J8BAAAAAAAAAAAAAAAAAMD/A0YEAAAAAPj/////f/4fAPwH+B8AAwAAAAAAAAAAAAAAAAD/AQAAAAAAAPj/////f/wHAPgD8D8AAwAAAAAAAAAAAAAAAADgHwAAAAAAAPj///////wDAPgAwH8AAQAAAAAAAAAAAAAAAADAHwAAAAAAAPz//////30AAPAAwH8AAAAAAAAAAAAAAAAAAAAAHAAAAAAAAPj//////wsAAPAAgH4AAQAAAAAAAAAAAAAAAAAAGEAAAAAAAPj//////wMBAPAAgHwAAAAAAAAAAAAAAAAAAAAAGPAhAAAAAPD///////cBAOAAgDiABAAAAAAAAAAAAAAAAAAAIPl/AAAAAOD///////8AAGABABBAFAAAAAAAAAAAAAAAAAAAgP7/AQAAAMD///////8AAAABgAAAHAAAAAAAAAAAAAAAAAAAAPz/AQAAAID///////8AAAABAAEgCAAAAAAAAAAAAAAAAAAAAPz/HwAAAAD/8P///38AAAAAAANgAAAAAAAAAAAAAAAAAAAAAPz/fwAAAAAAoP///z8AAAAAYAd4AAAAAAAAAAAAAAAAAAAAAPz/fwAAAAAAAP///x8AAAAAwAY8AAAAAAAAAAAAAAAAAAAAAP7//wAAAAAAAP///w8AAAAAgAc+AAAAAAAAAAAAAAAAAAAAAP///wAAAAAAAP///wcAAAAAgIM/TwAAAAAAAAAAAAAAAAAAAP///wEAAAAAgP///wMAAAAAAIc/QAQAAAAAAAAAAAAAAAAAgP///w8AAAAAgP///wEAAAAAAA6fAUQAAAAAAAAAAAAAAAAAAP////8AAAAAAP///wAAAAAAAB6ewuwDAgAAAAAAAAAAAAAAgP////8DAAAAAP7//wAAAAAAABwAAvAPAgAAAAAAAAAAAAAAgP////8PAAAAAPz/fwAAAAAAABAAAMCfAQAAAAAAAAAAAAAAAP////8PAAAAAPz//wAAAAAAAOADAIA/MAAAAAAAAAAAAAAAAP7///8PAAAAAPz/fwAAAAAAAAAPAMBngAAAAAAAAAAAAAAAAP7///8PAAAAAPz//wAAAAAAAAAACABAAAAAAAAAAAAAAAAAAPz///8HAAAAAPj//wAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAPz///8DAAAAAPj//wAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAPj///8BAAAAAPz//4AAAAAAAAAAAB8GAAAAAAAAAAAAAAAAAPj///8BAAAAAPz//8EAAAAAAAAAIB8OAAAAAAAAAAAAAAAAAPD///8BAAAAAP7//+AAAAAAAAAA+B8OACAAAAAAAAAAAAAAAMD///8BAAAAAP7/f/gAAAAAAAAA/H8eAAAAAAAAAAAAAAAAAID///8AAAAAAP7/H/gAAAAAAAAA/P8fAABAAAAAAAAAAAAAAAD///8AAAAAAPz/D3AAAAAAAAAA/v8/AAAAAAAAAAAAAAAAAAD///8AAAAAAPj/D3gAAAAAAADA//9/AAgAAAAAAAAAAAAAAAD//38AAAAAAPj/DzgAAAAAAADw////AAAAAAAAAAAAAAAAAAD//x8AAAAAAPD/DzgAAAAAAAD4////AQAAAAAAAAAAAAAAAAD//wMAAAAAAPD/DzgAAAAAAAD4////AwAAAAAAAAAAAAAAAID//wEAAAAAAPD/AwAAAAAAAAD4////AwAAAAAAAAAAAAAAAID//wEAAAAAAPD/AwAAAAAAAAD4////BwAAAAAAAAAAAAAAAID//wEAAAAAAOD/AwAAAAAAAAD4////BwAAAAAAAAAAAAAAAID//wAAAAAAAOD/AQAAAAAAAADw////BwAAAAAAAAAAAAAAAID//wAAAAAAAMD/AAAAAAAAAADw////AwAAAAAAAAAAAAAAAID/fwAAAAAAAIB/AAAAAAAAAADgf/z/AwAAAAAAAAAAAAAAAID/PwAAAAAAAIA/AAAAAAAAAADgB/D/AQAAAAAAAAAAAAAAAMD/HQAAAAAAAIABAAAAAAAAAADwAND/AQAAAAAAAAAAAAAAAMD/AwAAAAAAAAAAAAAAAAAAAAAAAID/AAAIAAAAAAAAAAAAAMD/BwAAAAAAAAAAAAAAAAAAAAAAAAD/AAAQAAAAAAAAAAAAAOD/AwAAAAAAAAAAAAAAAAAAAAAAAAA+AABwAAAAAAAAAAAAAOA/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4AAAAAAAAAAAAAOA/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAOAPAAAAAAAAAAAAAAAAAAAAAAAAAABwAAAGAAAAAAAAAAAAAMAPAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAADAAAAAAAAAAAAAPAPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMABAAAAAAAAAAAAAPADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOABAAAAAAAAAAAAAPAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPADAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAPABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPCBAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAcAAAAAAAAAAAAAAA+AABAAJ8//j8PAAAAAAAAAAAAAAAAAAAMAAAAAAAAAAAAAPD/fwD///////8/AAAAAAAAAAAAAAAAAIA+AAAAAAAAAAAAPP///8D/////////HwAAAAAAAAAAAAAAAIA9AAAAAAAA8Pz/////P/j//////////wMAAAAAAAAAAMAAAPB9AAAAAID/////////P/7///////////8BAAAAAAAAAOABAwB/AAAAAPD///////////////////////8AAAAAAFACPoD///9/AAAAAPD//////////////////////x8AAAAA+P////////8HAAAAAP///////////////////////wcAAAAA/v///////wMAAAAA/v///////////////////////wcAAAD8/////////w8AAA7w/////////////////////////w8AAMAB/////////wMAgB84/////////////////////////wEAAAAA/P///////3/w4AcA/////////////////////////wAAAADg//////////8/gM///////////////////////////wMAAADg/////////////f///////////////////////////z8A7wMA/v////////////////////////////////////////8/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

type GlobeNode = { lat: number; lon: number; land: boolean; c: string }

const GLOBE_NODES: GlobeNode[] = (() => {
  const MW = 288
  const MH = 144
  const bin = atob(GLOBE_LAND_B64)
  const land = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) land[i] = bin.charCodeAt(i)

  const isLand = (lon: number, lat: number) => {
    const gx = Math.floor(((lon + 180) / 360) * MW)
    const gy = Math.floor(((90 - lat) / 180) * MH)
    if (gx < 0 || gx >= MW || gy < 0 || gy >= MH) return false
    const b = gy * MW + gx
    return Boolean((land[b >> 3] >> (b & 7)) & 1)
  }

  const phrase = 'everypointonthisballisapathbacktoanotherone'
  const latStep = 3.05
  const nodes: GlobeNode[] = []
  let k = 0
  let run = 0
  let sea3 = 0
  for (let lat = -86; lat <= 86; lat += latStep) {
    const rl = Math.cos((lat * Math.PI) / 180)
    const n = Math.max(1, Math.round(98 * rl))
    for (let i = 0; i < n; i++) {
      const lon = -180 + (360 * i) / n
      const l = isLand(lon, lat)
      if (!l && sea3++ % 2) continue
      let letter = ''
      if (l && run++ % 2 === 0) letter = phrase.charAt(k++ % phrase.length)
      nodes.push({
        lat: (lat * Math.PI) / 180,
        lon: (lon * Math.PI) / 180,
        land: l,
        c: letter,
      })
    }
  }
  return nodes
})()

const GLOBE_QA = Math.PI / 24
const qang = (a: number) => Math.round(a / GLOBE_QA) * GLOBE_QA

function parseHexRgb(raw: string, fallback: [number, number, number]): [number, number, number] {
  const s = raw.trim()
  const hex = s.startsWith('#') ? s.slice(1) : ''
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b]
  }
  const rgbMatch = s.match(/^rgb\((\d+)[,\s]+(\d+)[,\s]+(\d+)\)$/)
  if (rgbMatch) return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])]
  return fallback
}

function AsciiGlobe({ online }: { online: boolean }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const spinRef = useRef(2.1)
  const tiltRef = useRef(-0.26)
  const velSpinRef = useRef(0)
  const velTiltRef = useRef(0)
  const dragRef = useRef({
    active: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
    lastT: 0,
    rad: 110,
  })

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    let dpr = Math.min(2, window.devicePixelRatio || 1)
    let raf = 0
    let prev = 0
    const sea: number[] = []
    const soil: number[] = []
    const land8: (number | string)[][] = Array.from({ length: 8 }, () => [])

    const syncSize = () => {
      const rect = wrap.getBoundingClientRect()
      dpr = Math.min(2, window.devicePixelRatio || 1)
      width = Math.max(160, Math.round(rect.width || wrap.clientWidth || 260))
      height = Math.max(160, Math.round(rect.height || wrap.clientHeight || 220))
      const cw = Math.round(width * dpr)
      const ch = Math.round(height * dpr)
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
      }
    }

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const drag = dragRef.current
      drag.active = true
      drag.pointerId = e.pointerId
      drag.lastX = e.clientX
      drag.lastY = e.clientY
      drag.lastT = performance.now()
      velSpinRef.current = 0
      velTiltRef.current = 0
      canvas.classList.add('is-grabbing')
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current
      if (!drag.active || e.pointerId !== drag.pointerId) return
      const now = performance.now()
      const dx = e.clientX - drag.lastX
      const dy = e.clientY - drag.lastY
      const dtSec = Math.max(0.004, Math.min(0.1, (now - drag.lastT) / 1000))
      drag.lastX = e.clientX
      drag.lastY = e.clientY
      drag.lastT = now

      const rad = Math.max(68, drag.rad)
      const dSpin = -dx / rad
      const dTilt = dy / rad
      spinRef.current += dSpin
      tiltRef.current = Math.max(-1.15, Math.min(1.15, tiltRef.current + dTilt))

      const rawVelSpin = Math.max(-10, Math.min(10, dSpin / dtSec))
      const rawVelTilt = Math.max(-6, Math.min(6, dTilt / dtSec))
      velSpinRef.current = velSpinRef.current * 0.55 + rawVelSpin * 0.45
      velTiltRef.current = velTiltRef.current * 0.55 + rawVelTilt * 0.45
    }

    const endDrag = (e: PointerEvent) => {
      const drag = dragRef.current
      if (!drag.active || e.pointerId !== drag.pointerId) return
      if (performance.now() - drag.lastT > 80) {
        velSpinRef.current = 0
        velTiltRef.current = 0
      }
      drag.active = false
      drag.pointerId = -1
      canvas.classList.remove('is-grabbing')
      try {
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
    }

    const renderFrame = (now: number) => {
      syncSize()
      if (!width || !height) return

      const dt = prev ? Math.min(64, Math.max(0, now - prev)) : 16
      const dtSec = dt / 1000
      prev = now
      const baseSpin = 0.2
      if (!dragRef.current.active) {
        const friction = Math.exp(-dtSec * 2.8)
        spinRef.current += (baseSpin + velSpinRef.current) * dtSec
        tiltRef.current = Math.max(-1.15, Math.min(1.15, tiltRef.current + velTiltRef.current * dtSec))
        velSpinRef.current *= friction
        velTiltRef.current *= friction
        if (Math.abs(velSpinRef.current) < 0.002) velSpinRef.current = 0
        if (Math.abs(velTiltRef.current) < 0.002) velTiltRef.current = 0
      }

      const csVar = getComputedStyle(document.documentElement)
      const [r, g, b] = online
        ? [219, 125, 37]
        : parseHexRgb(csVar.getPropertyValue('--ink'), [226, 228, 233])
      const ink = (a: number) => `rgba(${r},${g},${b},${Math.min(1, Math.max(0, a)).toFixed(3)})`

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      const rad = Math.max(68, Math.min(width / 2 - 4, height / 2 - 4))
      dragRef.current.rad = rad
      const cx = width / 2
      const cy = height / 2
      const fs = rad * 0.076
      const spin = spinRef.current
      const tilt = tiltRef.current
      const cs = Math.cos(spin)
      const sn = Math.sin(spin)
      const ct = Math.cos(tilt)
      const st = Math.sin(tilt)

      sea.length = 0
      soil.length = 0
      for (let i = 0; i < land8.length; i++) land8[i].length = 0

      for (let i = 0; i < GLOBE_NODES.length; i++) {
        const nd = GLOBE_NODES[i]
        const cl = Math.cos(nd.lat)
        const x0 = cl * Math.cos(nd.lon)
        const y0 = Math.sin(nd.lat)
        const z0 = cl * Math.sin(nd.lon)
        const x1 = x0 * cs - z0 * sn
        const z1 = x0 * sn + z0 * cs
        const y2 = y0 * ct - z1 * st
        const z2 = y0 * st + z1 * ct
        if (z2 <= 0.02) continue

        const px = cx + x1 * rad
        const py = cy - y2 * rad
        const depth = Math.min(0.999, z2)
        if (!nd.land) {
          sea.push(px, py, depth)
          continue
        }
        if (!nd.c) {
          soil.push(px, py, depth)
          continue
        }

        const tx0 = -Math.sin(nd.lon)
        const tz0 = Math.cos(nd.lon)
        const tx1 = tx0 * cs - tz0 * sn
        const tz1 = tx0 * sn + tz0 * cs
        const ang = qang(Math.atan2(tz1 * st, tx1))
        const bucket = Math.min(7, Math.max(0, (depth * 7.99) | 0))
        land8[bucket].push(px, py, ang, nd.c)
      }

      const dmin = Math.max(0.7, rad * 0.0065)
      const drawDots = (list: number[], base: number, gain: number, grow: number) => {
        for (let lvl = 0; lvl < 6; lvl++) {
          const z = (lvl + 0.5) / 6
          const dsz = dmin * grow * (0.55 + 0.75 * z)
          ctx.fillStyle = ink(base + gain * z)
          ctx.beginPath()
          for (let q = 0; q < list.length; q += 3) {
            const lv = list[q + 2] >= 1 ? 5 : (list[q + 2] * 6) | 0
            if (lv !== lvl) continue
            ctx.rect(list[q] - dsz / 2, list[q + 1] - dsz / 2, dsz, dsz)
          }
          ctx.fill()
        }
      }

      drawDots(sea, 0.1, 0.22, 1.0)
      drawDots(soil, 0.34, 0.46, 1.7)

      const face = csVar.getPropertyValue('--sans').trim() || '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (let bi = 0; bi < 8; bi++) {
        const arr = land8[bi]
        if (!arr.length) continue
        const zb = (bi + 0.5) / 8
        ctx.font = `bold ${(fs * (0.42 + 0.58 * zb)).toFixed(2)}px ${face}`
        ctx.fillStyle = ink(0.28 + 0.72 * Math.pow(zb, 0.6))
        for (let t = 0; t < arr.length; t += 4) {
          ctx.save()
          ctx.translate(arr[t] as number, arr[t + 1] as number)
          ctx.rotate(arr[t + 2] as number)
          ctx.fillText(arr[t + 3] as string, 0, 0)
          ctx.restore()
        }
      }
    }

    const step = (now: number) => {
      renderFrame(now)
      if (!document.hidden) {
        raf = requestAnimationFrame(step)
      } else {
        raf = 0
      }
    }

    const startLoop = () => {
      if (raf) cancelAnimationFrame(raf)
      prev = 0
      if (!document.hidden) {
        raf = requestAnimationFrame(step)
      }
    }

    const ro = new ResizeObserver(() => syncSize())
    ro.observe(wrap)
    const onVis = () => {
      if (document.hidden) {
        if (raf) { cancelAnimationFrame(raf); raf = 0 }
      } else {
        startLoop()
      }
    }
    const mo = new MutationObserver(() => {
      if (!raf && !document.hidden) startLoop()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-look'] })
    document.addEventListener('visibilitychange', onVis)
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', endDrag)
    canvas.addEventListener('pointercancel', endDrag)
    startLoop()

    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', endDrag)
      canvas.removeEventListener('pointercancel', endDrag)
      dragRef.current.active = false
      dragRef.current.pointerId = -1
      canvas.classList.remove('is-grabbing')
    }
  }, [online])

  return (
    <div ref={wrapRef} className="accessglobewrap" aria-hidden="true">
      <canvas ref={canvasRef} className="accessglobecanvas" />
    </div>
  )
}

function RollingDigit({ value }: { value: number }) {
  const prevRef = useRef(value)
  const [index, setIndex] = useState(value)
  const [instant, setInstant] = useState(true)

  useEffect(() => {
    const prev = prevRef.current
    if (prev === value) return
    prevRef.current = value
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setInstant(true)
      setIndex(value)
      return
    }
    if (prev === 9 && value === 0) {
      setInstant(false)
      setIndex(10)
      const timer = setTimeout(() => {
        setInstant(true)
        setIndex(0)
      }, 460)
      return () => clearTimeout(timer)
    }
    setInstant(false)
    setIndex(value)
  }, [value])

  return (
    <span className="rollcol">
      <span
        className={`rolltrack${instant ? ' instant' : ''}`}
        style={{ transform: `translateY(${-index * 38}px)` }}
      >
        <span>0</span><span>1</span><span>2</span><span>3</span><span>4</span>
        <span>5</span><span>6</span><span>7</span><span>8</span><span>9</span>
        <span>0</span>
      </span>
    </span>
  )
}

function UptimeTimer({ startedAt, online }: { startedAt: number | null; online: boolean }) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!online || !startedAt) {
      setElapsed(0)
      return
    }
    const sync = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    sync()
    const timer = setInterval(sync, 1000)
    return () => clearInterval(timer)
  }, [online, startedAt])

  const hrs = Math.min(99, Math.floor(elapsed / 3600))
  const mins = Math.floor((elapsed % 3600) / 60)
  const secs = elapsed % 60
  const digits = [Math.floor(hrs / 10), hrs % 10, Math.floor(mins / 10), mins % 10, Math.floor(secs / 10), secs % 10]

  return (
    <div className="accesstimer">
      <div className="accesstimerhead">
        <span className="accesstimerlabel">Server uptime</span>
      </div>
      <div className={`rollclock${online ? ' on' : ''}`} aria-label={`Uptime ${hrs} hours ${mins} minutes ${secs} seconds`}>
        <div className="rollgroup">
          <RollingDigit value={digits[0]} />
          <RollingDigit value={digits[1]} />
          <span className="rollunit">h</span>
        </div>
        <span className="rollsep">:</span>
        <div className="rollgroup">
          <RollingDigit value={digits[2]} />
          <RollingDigit value={digits[3]} />
          <span className="rollunit">m</span>
        </div>
        <span className="rollsep">:</span>
        <div className="rollgroup">
          <RollingDigit value={digits[4]} />
          <RollingDigit value={digits[5]} />
          <span className="rollunit">s</span>
        </div>
      </div>
    </div>
  )
}

type GuideStep = {
  id: number
  title: string
  actionUrl?: boolean
  desc: ReactNode
  art: ReactNode
}

const DECK_ROTATIONS = [4, -2, -9, 7]

type DeckSlot = {
  x: number
  y: number
  z: number
  rot: number
  scale: number
  opacity: number
  zIndex: number
  pointer: 'auto' | 'none'
}

function slotFor(offset: number, index: number): DeckSlot {
  const rot = DECK_ROTATIONS[index % DECK_ROTATIONS.length]
  if (offset === 0) {
    return { x: 0, y: 0, z: 0, rot: 0, scale: 1, opacity: 1, zIndex: 100, pointer: 'auto' }
  }
  if (offset > 0) {
    const x = offset * 22
    const y = offset * 6
    const z = -90 * offset
    const scale = Math.max(0.74, 0.94 - offset * 0.05)
    const opacity = offset === 1 ? 0.72 : offset === 2 ? 0.45 : 0.22
    return { x, y, z, rot, scale, opacity, zIndex: Math.max(1, 10 - offset), pointer: 'auto' }
  }
  return { x: -240, y: 0, z: -250, rot: -10, scale: 0.75, opacity: 0, zIndex: 0, pointer: 'none' }
}

function deckTransform(s: Pick<DeckSlot, 'x' | 'y' | 'z' | 'rot' | 'scale'>): string {
  return `translate3d(${s.x}px, ${s.y}px, ${s.z}px) rotateZ(${s.rot}deg) scale(${s.scale})`
}

function applySlot(el: HTMLButtonElement, slot: DeckSlot) {
  el.style.transform = deckTransform(slot)
  el.style.opacity = String(slot.opacity)
  el.style.zIndex = String(slot.zIndex)
  el.style.pointerEvents = slot.pointer
}

function SetupGuideDeck({ provider, onOpenDashboard }: { provider: AccessProvider; onOpenDashboard: () => void }) {
  const [activeIndex, setActiveIndex] = useState(0)
  const [displayIndex, setDisplayIndex] = useState(0)
  const activeRef = useRef(0)
  const animatingRef = useRef(false)
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([])
  const textRef = useRef<HTMLDivElement>(null)

  const cloudflareSteps: GuideStep[] = [
    {
      id: 1,
      title: '1. Zero Account Needed',
      actionUrl: true,
      desc: (
        <>
          Powered by{' '}
          <button type="button" className="accesslinkbtn" onClick={onOpenDashboard}>
            Cloudflare Quick Tunnels
          </button>{' '}
          — no account, sign-up, or authtoken required.
        </>
      ),
      art: (
        <svg viewBox="0 0 160 160" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id="hs-vg1" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#1f1a14" />
              <stop offset="100%" stopColor="#0e0e11" />
            </linearGradient>
            <linearGradient id="hs-vog1" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#db7d25" />
              <stop offset="100%" stopColor="#f59e0b" />
            </linearGradient>
          </defs>
          <rect width="160" height="160" fill="url(#hs-vg1)" />
          <circle cx="80" cy="65" r="44" fill="#db7d25" opacity="0.08" />
          <path d="M52 78 H108 C115 78 120 73 120 66 C120 60 115 55 109 55 C107 44 97 37 86 38 C76 38 68 45 65 54 C57 54 50 60 50 68 C50 74 51 78 52 78 Z" fill="url(#hs-vog1)" />
          <rect x="20" y="116" width="120" height="24" rx="6" fill="#18181b" stroke="#27272a" strokeWidth="1" />
          <text x="80" y="132" fill="#db7d25" fontFamily="monospace" fontSize="8.5" fontWeight="700" textAnchor="middle" letterSpacing="0.6">
            NO TOKEN NEEDED ↗
          </text>
        </svg>
      ),
    },
    {
      id: 2,
      title: '2. Click Start Tunnel',
      desc: "Hit 'Go live' at the top right to create your temporary HTTPS link automatically.",
      art: (
        <svg viewBox="0 0 160 160" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id="hs-vg2" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#1a1c23" />
              <stop offset="100%" stopColor="#0d0e12" />
            </linearGradient>
          </defs>
          <rect width="160" height="160" fill="url(#hs-vg2)" />
          <circle cx="80" cy="68" r="34" fill="#db7d25" opacity="0.14" />
          <circle cx="80" cy="68" r="24" fill="none" stroke="#db7d25" strokeWidth="1.5" />
          <polygon points="73,56 73,80 94,68" fill="#db7d25" />
          <rect x="30" y="116" width="100" height="24" rx="6" fill="rgba(219, 125, 37, 0.16)" stroke="#db7d25" strokeWidth="1" />
          <text x="80" y="132" fill="#db7d25" fontFamily="monospace" fontSize="9" fontWeight="700" textAnchor="middle">
            PORT 6969 LIVE
          </text>
        </svg>
      ),
    },
    {
      id: 3,
      title: '3. Zero Port Collisions',
      desc: 'Runs cleanly alongside tunnels in other projects — every tunnel reads its own HTTPS URL directly.',
      art: (
        <svg viewBox="0 0 160 160" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id="hs-vg3" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#181a17" />
              <stop offset="100%" stopColor="#0d0f0d" />
            </linearGradient>
          </defs>
          <rect width="160" height="160" fill="url(#hs-vg3)" />
          <rect x="20" y="42" width="120" height="24" rx="6" fill="#131514" stroke="#27272a" strokeWidth="1.2" />
          <text x="30" y="58" fill="#a1a1aa" fontFamily="monospace" fontSize="9">
            *.trycloudflare.com
          </text>
          <rect x="20" y="74" width="120" height="24" rx="6" fill="rgba(16, 185, 129, 0.1)" stroke="#10b981" strokeWidth="1.2" />
          <text x="30" y="90" fill="#10b981" fontFamily="monospace" fontSize="9" fontWeight="700">
            ISOLATED PROCESS
          </text>
          <text x="80" y="128" fill="#10b981" fontFamily="monospace" fontSize="9" fontWeight="700" textAnchor="middle">
            MULTI-PROJECT SAFE
          </text>
        </svg>
      ),
    },
    {
      id: 4,
      title: '4. Copy Proxy URL',
      desc: 'Paste your generated trycloudflare.com /v1/chat/completions Proxy URL into JanitorAI (app or web), SillyTavern, or any OpenAI-compatible client.',
      art: (
        <svg viewBox="0 0 160 160" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id="hs-vg4" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#211710" />
              <stop offset="100%" stopColor="#0f0c0a" />
            </linearGradient>
          </defs>
          <rect width="160" height="160" fill="url(#hs-vg4)" />
          <circle cx="80" cy="62" r="32" fill="#db7d25" opacity="0.12" />
          <path d="M60 62 L74 62 M86 62 L100 62" stroke="#db7d25" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="2 3" />
          <circle cx="56" cy="62" r="5" fill="#db7d25" />
          <circle cx="80" cy="62" r="7" fill="#10b981" />
          <circle cx="104" cy="62" r="5" fill="#db7d25" />
          <rect x="26" y="112" width="108" height="26" rx="6" fill="#db7d25" />
          <text x="80" y="128" fill="#ffffff" fontFamily="sans-serif" fontSize="9.5" fontWeight="700" textAnchor="middle" letterSpacing="0.5">
            COPY PROXY URL
          </text>
        </svg>
      ),
    },
  ]

  const tailscaleSteps: GuideStep[] = [
    {
      id: 1,
      title: '1. Permanent URL Forever',
      actionUrl: true,
      desc: (
        <>
          <button type="button" className="accesslinkbtn" onClick={onOpenDashboard}>
            Tailscale Funnel
          </button>{' '}
          gives this machine a free, permanent *.ts.net HTTPS URL that stays identical across restarts.
        </>
      ),
      art: (
        <svg viewBox="0 0 160 160" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id="hs-tsv1" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#161b26" />
              <stop offset="100%" stopColor="#0d0e12" />
            </linearGradient>
          </defs>
          <rect width="160" height="160" fill="url(#hs-tsv1)" />
          <circle cx="62" cy="52" r="5" fill="#52525b" />
          <circle cx="80" cy="52" r="5" fill="#db7d25" />
          <circle cx="98" cy="52" r="5" fill="#52525b" />
          <circle cx="62" cy="70" r="5" fill="#db7d25" />
          <circle cx="80" cy="70" r="5" fill="#db7d25" />
          <circle cx="98" cy="70" r="5" fill="#db7d25" />
          <circle cx="80" cy="88" r="5" fill="#db7d25" />
          <rect x="20" y="116" width="120" height="24" rx="6" fill="#18181b" stroke="#27272a" strokeWidth="1" />
          <text x="80" y="132" fill="#db7d25" fontFamily="monospace" fontSize="8.5" fontWeight="700" textAnchor="middle">
            STATIC *.TS.NET ↗
          </text>
        </svg>
      ),
    },
    {
      id: 2,
      title: '2. Sign In Once',
      desc: "Click 'Go live' (or 'Install Tailscale' first on Linux) to open browser login once — your permanent link stays saved.",
      art: cloudflareSteps[1].art,
    },
    {
      id: 3,
      title: '3. Approve Funnel Once',
      desc: 'On your first run, Tailscale may prompt a one-click approval link to allow public HTTPS Funnel access on your tailnet.',
      art: cloudflareSteps[2].art,
    },
    {
      id: 4,
      title: '4. Reuse Same Proxy URL',
      desc: 'Copy your permanent https://<device>.<tailnet>.ts.net/v1/chat/completions Proxy URL into JanitorAI (app or web) or SillyTavern — it will never randomize.',
      art: cloudflareSteps[3].art,
    },
  ]

  const steps = provider === 'tailscale' ? tailscaleSteps : cloudflareSteps

  useEffect(() => {
    cardRefs.current.forEach((el, idx) => {
      if (el) applySlot(el, slotFor(idx - activeRef.current, idx))
    })
  }, [])

  const goStep = (targetIndex: number) => {
    if (animatingRef.current) return
    const prevIndex = activeRef.current
    if (targetIndex === prevIndex || targetIndex < 0 || targetIndex >= steps.length) return

    const dir = targetIndex > prevIndex ? 1 : -1
    activeRef.current = targetIndex
    animatingRef.current = true
    setActiveIndex(targetIndex)

    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)'
    const textEl = textRef.current
    if (textEl) {
      const outAnim = textEl.animate(
        [
          { opacity: 1, transform: 'translateY(0px)' },
          { opacity: 0, transform: `translateY(${dir === 1 ? -22 : 22}px)` },
        ],
        { duration: 190, easing },
      )
      outAnim.onfinish = () => {
        setDisplayIndex(targetIndex)
        textEl.animate(
          [
            { opacity: 0, transform: `translateY(${dir === 1 ? 22 : -22}px)` },
            { opacity: 1, transform: 'translateY(0px)' },
          ],
          { duration: 320, easing },
        )
      }
    } else {
      setDisplayIndex(targetIndex)
    }

    cardRefs.current.forEach((card, index) => {
      if (!card) return
      const prevOffset = index - prevIndex
      const newOffset = index - targetIndex
      const fromSlot = slotFor(prevOffset, index)
      const toSlot = slotFor(newOffset, index)

      if (prevOffset === 0 && newOffset !== 0) {
        card.style.zIndex = '80'
        card.style.pointerEvents = 'none'
        const exitSlot = {
          x: dir === 1 ? -240 : 240,
          y: 0,
          z: -250,
          rot: dir === 1 ? -10 : 10,
          scale: 0.75,
        }
        const anim = card.animate(
          [
            { transform: deckTransform(fromSlot), opacity: 1 },
            { transform: deckTransform(exitSlot), opacity: 0 },
          ],
          { duration: 750, easing },
        )
        anim.onfinish = () => applySlot(card, toSlot)
        return
      }

      if (newOffset === 0) {
        card.style.zIndex = '100'
        card.style.pointerEvents = 'auto'
        const swoopSlot = {
          x: dir === 1 ? -195 : 195,
          y: 0,
          z: 150,
          rot: dir === 1 ? -5 : 5,
          scale: 1.05,
        }
        const anim = card.animate(
          [
            { transform: deckTransform(fromSlot), opacity: Math.max(0.55, fromSlot.opacity), offset: 0 },
            { transform: deckTransform(swoopSlot), opacity: 1, offset: 0.48 },
            { transform: deckTransform(toSlot), opacity: 1, offset: 1 },
          ],
          { duration: 750, easing },
        )
        anim.onfinish = () => applySlot(card, toSlot)
        return
      }

      card.style.zIndex = String(toSlot.zIndex)
      card.style.pointerEvents = toSlot.pointer
      const anim = card.animate(
        [
          { transform: deckTransform(fromSlot), opacity: fromSlot.opacity },
          { transform: deckTransform(toSlot), opacity: toSlot.opacity },
        ],
        { duration: 750, easing },
      )
      anim.onfinish = () => applySlot(card, toSlot)
    })

    setTimeout(() => {
      animatingRef.current = false
    }, 760)
  }

  const currentStep = steps[displayIndex]

  return (
    <div className="accessguide">
      <div className="accessdeckstage" aria-label="Tunnel setup cards">
        {steps.map((step, index) => (
          <button
            key={step.id}
            ref={(el) => { cardRefs.current[index] = el }}
            type="button"
            className={`accesscard${index === activeIndex ? ' active' : ''}`}
            onClick={() => {
              if (index === activeIndex) {
                if (step.actionUrl) onOpenDashboard()
              } else {
                goStep(index)
              }
            }}
            title={index === activeIndex && step.actionUrl ? 'Open tunnel docs' : step.title}
          >
            {step.art}
          </button>
        ))}
      </div>

      <div className="accessdeckcontent">
        <div className="accessdeckmeta">
          <span className="accessdeckcount">{activeIndex + 1} / {steps.length}</span>
        </div>

        <div ref={textRef} className="accessdecktext">
          <h3>{currentStep.title}</h3>
          <p>{currentStep.desc}</p>
        </div>

        <div className="accessdecknav">
          <button
            type="button"
            className="accessnavbtn"
            disabled={activeIndex === 0}
            onClick={() => goStep(activeIndex - 1)}
            aria-label="Previous step"
            title="Previous step"
          >
            <IconBack />
          </button>
          <button
            type="button"
            className="accessnavbtn"
            disabled={activeIndex === steps.length - 1}
            onClick={() => goStep(activeIndex + 1)}
            aria-label="Next step"
            title="Next step"
          >
            <IconForward />
          </button>
        </div>
      </div>
    </div>
  )
}

export function AccessView({ say }: { say: (text: string) => void }) {
  const [status, setStatus] = useState<AccessStatus>({
    provider: 'tailscale',
    state: 'offline',
    installed: true,
    loggedIn: false,
    authUrl: '',
    port: 6969,
    publicUrl: '',
    endpointUrl: '',
    startedAt: null,
    uptimeSeconds: 0,
    error: '',
  })
  const [portDraft, setPortDraft] = useState('6969')
  const portDirtyRef = useRef(false)
  const [busy, setBusy] = useState<'install' | 'start' | 'stop' | 'refresh' | 'provider' | null>(null)
  const [copied, setCopied] = useState(false)
  const [savedApiKey, setSavedApiKey] = useState('')
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [savingApiKey, setSavingApiKey] = useState(false)
  const [apiKeyCopied, setApiKeyCopied] = useState(false)

  const applyStatus = useCallback((next: AccessStatus) => {
    setStatus(next)
    if (!portDirtyRef.current) setPortDraft(String(next.port || 6969))
  }, [])

  const load = useCallback(async () => {
    try {
      const [s, key] = await Promise.all([
        desk.call('access:status') as Promise<AccessStatus>,
        desk.call('access:apiKey:get').catch(() => '') as Promise<string>,
      ])
      setStatus(s)
      setPortDraft(String(s.port || 6969))
      portDirtyRef.current = false
      const cleanKey = typeof key === 'string' ? key.trim() : ''
      setSavedApiKey(cleanKey)
      setApiKeyDraft(cleanKey)
    } catch (e) {
      say(reason(e))
    }
  }, [say])

  useEffect(() => {
    void load()
    const off = desk.on('access', (val) => applyStatus(val as AccessStatus))
    return off
  }, [load, applyStatus])

  const openDashboard = (url?: string) => {
    void desk.call('access:open', url).catch((e: unknown) => say(reason(e)))
  }

  const switchProvider = async (nextProvider: AccessProvider) => {
    if (busy || nextProvider === status.provider) return
    setBusy('provider')
    try {
      const next = await desk.call('access:provider', nextProvider) as AccessStatus
      portDirtyRef.current = false
      applyStatus(next)
    } catch (e) {
      say(reason(e))
    } finally {
      setBusy(null)
    }
  }

  const install = async () => {
    if (busy) return
    setBusy('install')
    try {
      const next = await desk.call('access:install') as AccessStatus
      applyStatus(next)
      const label = next.provider === 'tailscale' ? 'Tailscale' : 'cloudflared'
      say(next.installed ? `${label} installed and verified` : (next.error || `Could not install ${label}`))
    } catch (e) {
      say(reason(e))
    } finally {
      setBusy(null)
    }
  }

  const start = async () => {
    if (busy) return
    const parsed = Number.parseInt(portDraft.trim(), 10)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      say('Enter a valid local port between 1 and 65535')
      return
    }
    setBusy('start')
    try {
      const next = await desk.call('access:start', parsed) as AccessStatus
      portDirtyRef.current = false
      applyStatus(next)
      if (next.state === 'online') say(`Tunnel live on port ${next.port}`)
      else if (next.state === 'needs_login') say('Finish approval in your browser to bring the tunnel online')
      else if (next.error) say(next.error)
    } catch (e) {
      say(reason(e))
    } finally {
      setBusy(null)
    }
  }

  const stop = async () => {
    if (busy) return
    setBusy('stop')
    try {
      const next = await desk.call('access:stop') as AccessStatus
      portDirtyRef.current = false
      applyStatus(next)
      say('Tunnel stopped')
    } catch (e) {
      say(reason(e))
    } finally {
      setBusy(null)
    }
  }

  const refresh = async () => {
    if (busy) return
    setBusy('refresh')
    try {
      const prevUrl = status.publicUrl
      const prevState = status.state
      const next = await desk.call('access:refresh') as AccessStatus
      portDirtyRef.current = false
      applyStatus(next)
      if (next.state === 'online' && prevState === 'online' && next.publicUrl && next.publicUrl !== prevUrl) {
        say('Tunnel dropped and was restarted automatically')
      } else if (next.state === 'online') {
        say('Tunnel is live and reachable')
      } else if (next.error) {
        say(next.error)
      }
    } catch (e) {
      say(reason(e))
    } finally {
      setBusy(null)
    }
  }

  const copyEndpoint = async () => {
    if (!status.endpointUrl) return
    try {
      await navigator.clipboard?.writeText(status.endpointUrl)
      setCopied(true)
      say('Proxy URL copied')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      say('Could not copy to clipboard')
    }
  }

  const saveApiKey = async (nextRaw: string) => {
    if (savingApiKey) return
    const clean = nextRaw.trim()
    setSavingApiKey(true)
    try {
      await desk.call('access:apiKey:set', clean)
      setSavedApiKey(clean)
      setApiKeyDraft(clean)
      say(clean ? 'Proxy API key saved' : 'Proxy API key cleared (open access)')
    } catch (e) {
      say(reason(e))
    } finally {
      setSavingApiKey(false)
    }
  }

  const generateApiKey = () => {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    const generated = `sl-${hex}`
    setShowApiKey(true)
    setApiKeyDraft(generated)
  }

  const copyApiKey = async () => {
    const target = apiKeyDraft.trim() || savedApiKey
    if (!target) return
    try {
      await navigator.clipboard?.writeText(target)
      setApiKeyCopied(true)
      say('API key copied')
      setTimeout(() => setApiKeyCopied(false), 2000)
    } catch {
      say('Could not copy to clipboard')
    }
  }

  const apiKeyDirty = apiKeyDraft.trim() !== savedApiKey

  const isTailscale = status.provider === 'tailscale'
  const online = status.state === 'online'
  const needsLogin = status.state === 'needs_login'
  const binLabel = isTailscale ? 'Tailscale' : 'cloudflared'
  const stateLabel = status.state === 'not_installed'
    ? `${binLabel} not installed`
    : online
      ? 'Online'
      : status.state === 'starting'
        ? 'Starting…'
        : needsLogin
          ? 'Waiting for browser sign-in'
          : status.state === 'error'
            ? 'Error'
            : 'Offline'

  const idleEndpointHint = isTailscale
    ? 'Click Go live to get your permanent HTTPS link for JanitorAI.'
    : 'Click Go live to get an instant HTTPS link for JanitorAI.'

  return (
    <div className="page accesspage">
      <div className="pagebody wide">
        <header className="pagehead row rise">
          <div className="grow">
            <h1>Access</h1>
            <p>
              {isTailscale
                ? 'Permanent link — stays the exact same every time you open Sunless.'
                : 'Instant link — no account needed, creates a new URL each time you restart.'}
            </p>
          </div>
          <div className="row accessactions" data-tour="access-actions">
            {!status.installed ? (
              <button className="btn small" disabled={busy !== null} onClick={install} title={`Install isolated ${binLabel}`}>
                {busy === 'install' ? 'Installing...' : `Install ${binLabel}`}
              </button>
            ) : online ? (
              <span className="golivewrap">
                {busy !== 'stop' && (
                  <span className="golivehint" aria-hidden="true">
                    <img className="golivetung" src={tungtungImg} alt="" />
                    <span className="golivelabel">Press here to Stop</span>
                    <svg className="golivearrow" viewBox="0 0 72 44" fill="none">
                      <path
                        d="M6 7 C 18 4, 29 14, 24 23 C 20 30, 12 24, 18 17 C 26 9, 44 13, 46 37"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M39 30 L 46 38 L 53 30"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                )}
                <button className="btn small quiet" disabled={busy !== null} onClick={stop} title="Turn off your live link">
                  <IconStop />
                  {busy === 'stop' ? 'Turning off...' : 'Turn off'}
                </button>
              </span>
            ) : needsLogin ? (
              <>
                <button className="btn small" disabled={busy !== null} onClick={() => openDashboard(status.authUrl)} title="Finish sign-in in your browser">
                  Open browser ↗
                </button>
                <button className="btn small quiet" disabled={busy !== null} onClick={stop} title="Cancel sign-in wait">
                  <IconStop />
                  Cancel
                </button>
              </>
            ) : (
              <span className="golivewrap">
                {busy !== 'start' && (
                  <span className="golivehint" aria-hidden="true">
                    <img className="golivetung" src={tungtungImg} alt="" />
                    <span className="golivelabel">Press here to start</span>
                    <svg className="golivearrow" viewBox="0 0 72 44" fill="none">
                      <path
                        d="M6 7 C 18 4, 29 14, 24 23 C 20 30, 12 24, 18 17 C 26 9, 44 13, 46 37"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M39 30 L 46 38 L 53 30"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                )}
                <button className="btn small" disabled={busy !== null} onClick={start} title="Turn on your live HTTPS link">
                  <IconPlay />
                  {busy === 'start' ? 'Going live...' : 'Go live'}
                </button>
              </span>
            )}
            <button className="btn small quiet" disabled={busy !== null} onClick={refresh} title="Refresh link status">
              <IconReload />
              Refresh
            </button>
            <button className="btn small quiet" disabled={!status.endpointUrl} onClick={copyEndpoint} title={copied ? 'Copied Proxy URL' : 'Copy your Proxy URL'}>
              {copied ? <IconCheck /> : <IconCopy />}
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </header>

        <div className="accesslayout">
          <aside className="accesscolleft rise" style={{ '--i': 1 } as CSSProperties}>
            <AsciiGlobe online={online} />
            <div className="accesstimerpanel">
              <UptimeTimer startedAt={status.startedAt} online={online} />
              <div className="accessmeta">
                <div title={`Local HTTP address forwarded by ${binLabel}`}>
                  <span>Gateway target</span>
                  <strong>localhost:{status.port}</strong>
                </div>
                <div title="Transport security protocol for the public endpoint">
                  <span>Protocol</span>
                  <strong>{online ? 'HTTPS TLS 1.3' : 'Standby'}</strong>
                </div>
              </div>
            </div>
          </aside>

          <div className="accesscolright">
            <section className="cookiesect rise" style={{ '--i': 1 } as CSSProperties}>
              <div className="accessprovrow">
                <div className="accessprov" role="tablist" aria-label="Tunnel provider">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isTailscale}
                    className={isTailscale ? 'on' : ''}
                    disabled={busy !== null}
                    onClick={() => void switchProvider('tailscale')}
                  >
                    Permanent link
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isTailscale}
                    className={!isTailscale ? 'on' : ''}
                    disabled={busy !== null}
                    onClick={() => void switchProvider('cloudflare')}
                  >
                    Instant link
                  </button>
                </div>
                <span className="accessprovnote">
                  {isTailscale ? 'Same URL every time' : 'No account · new URL on restart'}
                </span>
              </div>

              <div className="accessstatusrow">
                <div className="accessstate">
                  <i className={`accessdot ${status.state}`} aria-hidden="true" />
                  <span className="accessstatelabel">{stateLabel}</span>
                  {status.error && <span className="accesserr" title={status.error}>{status.error}</span>}
                </div>
                <label className="accessport" title={online ? 'Stop tunnel to change port' : 'Local gateway port exposed by the tunnel'}>
                  <span>Port</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={portDraft}
                    disabled={online || busy !== null}
                    onChange={(e) => {
                      setPortDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 5))
                      portDirtyRef.current = true
                    }}
                  />
                </label>
              </div>

              {needsLogin && status.authUrl && (
                <button
                  type="button"
                  className="accessauthbtn"
                  onClick={() => openDashboard(status.authUrl)}
                >
                  <span>Complete Tailscale verification in your browser to go online</span>
                  <span>Open link ↗</span>
                </button>
              )}

              <button
                type="button"
                className={`accessendpoint${online ? ' live' : ''}`}
                disabled={!online}
                title={status.endpointUrl || undefined}
                onClick={copyEndpoint}
              >
                <span className="accessendpointlabel">Proxy URL</span>
                <span className="accessendpointurl">
                  {status.endpointUrl || idleEndpointHint}
                </span>
              </button>

              <div className="accessendpoint" style={{ cursor: 'text', gap: 8 }}>
                <span className="accessendpointlabel">API Key</span>
                <input
                  type={showApiKey ? 'text' : 'password'}
                  className="accessendpointurl"
                  style={{ background: 'transparent', border: 0, outline: 'none', padding: 0, minWidth: 0, color: 'var(--ink)' }}
                  value={apiKeyDraft}
                  disabled={savingApiKey}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="Optional — leave empty for open access"
                  aria-label="Custom proxy API key"
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && apiKeyDirty) void saveApiKey(apiKeyDraft)
                  }}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
                  {(apiKeyDraft.trim() || savedApiKey) && (
                    <button
                      type="button"
                      className="btn small quiet"
                      style={{ height: 22, padding: '0 6px', fontSize: 10 }}
                      onClick={() => setShowApiKey((v) => !v)}
                      title={showApiKey ? 'Hide API key' : 'Show API key'}
                    >
                      {showApiKey ? 'Hide' : 'Show'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn small quiet"
                    style={{ height: 22, padding: '0 6px', fontSize: 10 }}
                    disabled={savingApiKey}
                    onClick={generateApiKey}
                    title="Generate a random API key"
                  >
                    Generate
                  </button>
                  {(apiKeyDraft.trim() || savedApiKey) && (
                    <button
                      type="button"
                      className="btn small quiet"
                      style={{ height: 22, padding: '0 6px', fontSize: 10 }}
                      onClick={() => void copyApiKey()}
                      title="Copy API key"
                    >
                      {apiKeyCopied ? <IconCheck /> : <IconCopy />}
                    </button>
                  )}
                  {savedApiKey && !apiKeyDirty && (
                    <button
                      type="button"
                      className="btn small quiet"
                      style={{ height: 22, padding: '0 6px', fontSize: 10 }}
                      disabled={savingApiKey}
                      onClick={() => void saveApiKey('')}
                      title="Remove API key requirement"
                    >
                      Clear
                    </button>
                  )}
                  {apiKeyDirty && (
                    <button
                      type="button"
                      className="btn small"
                      style={{ height: 22, padding: '0 8px', fontSize: 10 }}
                      disabled={savingApiKey}
                      onClick={() => void saveApiKey(apiKeyDraft)}
                    >
                      {savingApiKey ? '…' : 'Save'}
                    </button>
                  )}
                </div>
              </div>

              <div className="settings-row" style={{ marginTop: 4 }}>
                <div className="grow">
                  <b>Kimi web search</b>
                  <span>Enable web search on external apps using this link.</span>
                </div>
                <Toggle
                  on={Boolean(status.kimiWebSearch)}
                  set={(on) => {
                    void (desk.call('access:kimiWebSearch', on) as Promise<AccessStatus>)
                      .then((next) => {
                        applyStatus(next)
                        say(on ? 'External Kimi web search enabled' : 'External Kimi web search disabled')
                      })
                      .catch((e) => say(reason(e)))
                  }}
                  label="Kimi web search for external proxy clients"
                />
              </div>
            </section>

            <section className="cookiesect divided rise" style={{ '--i': 2 } as CSSProperties}>
              <div className="cookiesecthead">
                <div className="grow">
                  <h2>Quick setup guide</h2>
                </div>
              </div>

              <SetupGuideDeck key={status.provider} provider={status.provider} onOpenDashboard={() => openDashboard()} />
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

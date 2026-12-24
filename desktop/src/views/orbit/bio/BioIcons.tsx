import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { size?: number }

const base = (size = 16): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
})

export function IconMove({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M5 3.5l13 8.2-5.7 1.4-2.8 5.4L5 3.5z" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconHand({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M18 11V6a1.5 1.5 0 0 0-3 0v4" />
      <path d="M15 10V4.5a1.5 1.5 0 0 0-3 0V10" />
      <path d="M12 10V5.5a1.5 1.5 0 0 0-3 0V12" />
      <path d="M9 12v-1.5a1.5 1.5 0 0 0-3 0V15a6 6 0 0 0 12 0v-4a1.5 1.5 0 0 0-3 0" />
    </svg>
  )
}

export function IconScale({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="4" y="10" width="10" height="10" rx="1.5" />
      <path d="M11 13l8-8" />
      <path d="M14 5h5v5" />
    </svg>
  )
}

export function IconFrame({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="8" y1="3" x2="8" y2="21" />
      <line x1="16" y1="3" x2="16" y2="21" />
      <line x1="3" y1="8" x2="21" y2="8" />
      <line x1="3" y1="16" x2="21" y2="16" />
    </svg>
  )
}

export function IconSection({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h8v-5" />
    </svg>
  )
}

export function IconSlice({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M18.5 5.5L8.5 15.5l-4 1 1-4 10-10a2.1 2.1 0 0 1 3 3z" />
      <line x1="3" y1="20" x2="21" y2="20" strokeDasharray="2.5 2.5" />
    </svg>
  )
}

export function IconRect({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="4" y="4" width="16" height="16" rx="1.5" />
    </svg>
  )
}

export function IconEllipse({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="12" cy="12" r="8" />
    </svg>
  )
}

export function IconLine({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="19" x2="19" y2="5" />
    </svg>
  )
}

export function IconArrow({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="19" x2="19" y2="5" />
      <polyline points="11 5 19 5 19 13" />
    </svg>
  )
}

export function IconPolygon({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <polygon points="12 4 20 19 4 19" />
    </svg>
  )
}

export function IconStar({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <polygon points="12 3.5 14.7 9 20.8 9.9 16.4 14.1 17.5 20.1 12 17.2 6.5 20.1 7.6 14.1 3.2 9.9 9.3 9 12 3.5" />
    </svg>
  )
}

export function IconImage({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="9" cy="9.5" r="1.5" />
      <path d="M20.5 15.5l-4.5-4.5-6.5 6.5" />
    </svg>
  )
}

export function IconPen({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M12 19l7-7-3-7-7 3-7 7 10 4z" />
      <path d="M12 19l-4-4" />
      <circle cx="12.5" cy="11.5" r="1.3" fill="currentColor" />
    </svg>
  )
}

export function IconPencil({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5z" />
    </svg>
  )
}

export function IconText({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M5 6V4.5h14V6" />
      <line x1="12" y1="4.5" x2="12" y2="19.5" />
      <line x1="9" y1="19.5" x2="15" y2="19.5" />
    </svg>
  )
}

export function IconComment({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.9-3.2A7.5 7.5 0 1 1 20 11.5z" />
    </svg>
  )
}

export function IconComponents({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1" transform="rotate(45 7.25 7.25)" />
      <circle cx="17" cy="7.5" r="3" />
      <rect x="4" y="14" width="6" height="6" rx="1" />
      <polygon points="17 13.5 20.5 20 13.5 20" />
    </svg>
  )
}

export function IconActions({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <polygon points="13 2.5 5.5 13 11.5 13 10.5 21.5 18.5 11 12.5 11 13 2.5" />
    </svg>
  )
}

export function IconPreviewMode({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="6.5" cy="17.5" r="2.5" />
      <path d="M8.5 15.5l9-9" />
      <polyline points="12.5 6.5 17.5 6.5 17.5 11.5" />
    </svg>
  )
}

export function IconCodeMode({ size = 16, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <polyline points="8 7 3 12 8 17" />
      <polyline points="16 7 21 12 16 17" />
      <line x1="13.5" y1="5.5" x2="10.5" y2="18.5" />
    </svg>
  )
}

export function IconChevronDown({ size = 10, ...p }: P) {
  return (
    <svg {...base(size)} strokeWidth={2} {...p}>
      <polyline points="6 9 12 15 18 9" />
    </svg>
  )
}

export function IconCheck({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} strokeWidth={2.2} {...p}>
      <polyline points="4.5 12.5 9.5 17.5 19.5 6.5" />
    </svg>
  )
}

export function IconEye({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z" />
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  )
}

export function IconEyeOff({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.6A9.8 9.8 0 0 1 12 5.5c6.5 0 10 6.5 10 6.5a18 18 0 0 1-3.3 4.2" />
      <path d="M6.4 6.4A18 18 0 0 0 2 12s3.5 6.5 10 6.5a9.6 9.6 0 0 0 4.3-1" />
    </svg>
  )
}

export function IconLock({ size = 12, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
    </svg>
  )
}

export function IconUnlock({ size = 12, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 7.6-1.6" />
    </svg>
  )
}

export function IconSearch({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="11" cy="11" r="6.5" />
      <line x1="16" y1="16" x2="20.5" y2="20.5" />
    </svg>
  )
}

export function IconCollapsePanel({ size = 14, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="9" y1="4" x2="9" y2="20" />
    </svg>
  )
}

export function IconLink({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M10 14l4-4" />
      <path d="M7.5 16.5a3.5 3.5 0 0 1 0-5l2-2a3.5 3.5 0 0 1 5 0" />
      <path d="M16.5 7.5a3.5 3.5 0 0 1 0 5l-2 2a3.5 3.5 0 0 1-5 0" />
    </svg>
  )
}

export function IconRotate90({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M20 12a8 8 0 1 1-2.3-5.7" />
      <polyline points="20 4 20 9 15 9" />
    </svg>
  )
}

export function IconFlipH({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="12" y1="3" x2="12" y2="21" strokeDasharray="2 2" />
      <polygon points="9 7 4 17 9 17" />
      <polygon points="15 7 20 17 15 17" />
    </svg>
  )
}

export function IconFlipV({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="3" y1="12" x2="21" y2="12" strokeDasharray="2 2" />
      <polygon points="7 9 17 4 17 9" />
      <polygon points="7 15 17 20 17 15" />
    </svg>
  )
}

export function IconCorners({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M4 9V6a2 2 0 0 1 2-2h3" />
      <path d="M15 4h3a2 2 0 0 1 2 2v3" />
      <path d="M20 15v3a2 2 0 0 1-2 2h-3" />
      <path d="M9 20H6a2 2 0 0 1-2-2v-3" />
    </svg>
  )
}

export function IconAlignLeft({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="4" x2="4" y2="20" />
      <rect x="7" y="6" width="12" height="4" rx="1" />
      <rect x="7" y="13" width="8" height="4" rx="1" />
    </svg>
  )
}

export function IconAlignCenterH({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="12" y1="3" x2="12" y2="21" />
      <rect x="5" y="6" width="14" height="4" rx="1" />
      <rect x="7.5" y="13" width="9" height="4" rx="1" />
    </svg>
  )
}

export function IconAlignRight({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="20" y1="4" x2="20" y2="20" />
      <rect x="5" y="6" width="12" height="4" rx="1" />
      <rect x="9" y="13" width="8" height="4" rx="1" />
    </svg>
  )
}

export function IconAlignTop({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="4" x2="20" y2="4" />
      <rect x="6" y="7" width="4" height="12" rx="1" />
      <rect x="13" y="7" width="4" height="8" rx="1" />
    </svg>
  )
}

export function IconAlignCenterV({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="3" y1="12" x2="21" y2="12" />
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="13" y="7.5" width="4" height="9" rx="1" />
    </svg>
  )
}

export function IconAlignBottom({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="20" x2="20" y2="20" />
      <rect x="6" y="5" width="4" height="12" rx="1" />
      <rect x="13" y="9" width="4" height="8" rx="1" />
    </svg>
  )
}

export function IconDuplicate({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </svg>
  )
}

export function IconTrash({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <polyline points="4 6 20 6" />
      <path d="M18 6l-1 13a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 6" />
      <path d="M9 6V4h6v2" />
    </svg>
  )
}

export function IconGrid({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="1.5" />
      <line x1="9.2" y1="3.5" x2="9.2" y2="20.5" />
      <line x1="14.8" y1="3.5" x2="14.8" y2="20.5" />
      <line x1="3.5" y1="9.2" x2="20.5" y2="9.2" />
      <line x1="3.5" y1="14.8" x2="20.5" y2="14.8" />
    </svg>
  )
}

export function IconSunEffect({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="12" cy="12" r="3.5" />
      <line x1="12" y1="3" x2="12" y2="5.5" />
      <line x1="12" y1="18.5" x2="12" y2="21" />
      <line x1="3" y1="12" x2="5.5" y2="12" />
      <line x1="18.5" y1="12" x2="21" y2="12" />
      <line x1="5.6" y1="5.6" x2="7.4" y2="7.4" />
      <line x1="16.6" y1="16.6" x2="18.4" y2="18.4" />
      <line x1="18.4" y1="5.6" x2="16.6" y2="7.4" />
      <line x1="7.4" y1="16.6" x2="5.6" y2="18.4" />
    </svg>
  )
}

export function IconOpacity({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 4.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconCornerRadius({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M6 18V11a5 5 0 0 1 5-5h7" />
    </svg>
  )
}

export function IconAngle({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M5 18h14" />
      <path d="M5 18L15 6" />
      <path d="M11 18a6 6 0 0 0-2.4-4.8" />
    </svg>
  )
}

export function IconVariablesDots({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="8" cy="8" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="16" cy="8" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="8" cy="16" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="16" cy="16" r="1.7" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function IconLineHeight({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="4.5" x2="19" y2="4.5" />
      <line x1="5" y1="19.5" x2="19" y2="19.5" />
      <path d="M9 16l3-8 3 8" />
      <line x1="10" y1="13.5" x2="14" y2="13.5" />
    </svg>
  )
}

export function IconLetterSpacing({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="5" x2="4" y2="19" />
      <line x1="20" y1="5" x2="20" y2="19" />
      <path d="M9 16l3-8 3 8" />
      <line x1="10" y1="13.5" x2="14" y2="13.5" />
    </svg>
  )
}

export function IconParagraphSpacing({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="6" x2="19" y2="6" />
      <line x1="5" y1="10" x2="15" y2="10" />
      <line x1="5" y1="15" x2="19" y2="15" />
      <line x1="5" y1="19" x2="13" y2="19" />
    </svg>
  )
}

export function IconAutoWidth({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M5 9l3 3-3 3" />
      <path d="M19 9l-3 3 3 3" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </svg>
  )
}

export function IconAutoHeight({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="6" y="4.5" width="12" height="5" rx="1" />
      <rect x="6" y="14.5" width="12" height="5" rx="1" />
    </svg>
  )
}

export function IconFixedSize({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="6" x2="4" y2="18" />
      <line x1="20" y1="6" x2="20" y2="18" />
      <line x1="7" y1="12" x2="17" y2="12" />
    </svg>
  )
}

export function IconTextAlignLeft({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="10" x2="14" y2="10" />
      <line x1="4" y1="14" x2="18" y2="14" />
      <line x1="4" y1="18" x2="12" y2="18" />
    </svg>
  )
}

export function IconTextAlignCenter({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="7" y1="10" x2="17" y2="10" />
      <line x1="5" y1="14" x2="19" y2="14" />
      <line x1="8" y1="18" x2="16" y2="18" />
    </svg>
  )
}

export function IconTextAlignRight({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="10" y1="10" x2="20" y2="10" />
      <line x1="6" y1="14" x2="20" y2="14" />
      <line x1="12" y1="18" x2="20" y2="18" />
    </svg>
  )
}

export function IconTextAlignJustify({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="10" x2="20" y2="10" />
      <line x1="4" y1="14" x2="20" y2="14" />
      <line x1="4" y1="18" x2="20" y2="18" />
    </svg>
  )
}

export function IconTextVerticalTop({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="5" x2="19" y2="5" />
      <line x1="12" y1="9" x2="12" y2="19" />
      <polyline points="8.5 12.5 12 9 15.5 12.5" />
    </svg>
  )
}

export function IconTextVerticalMiddle({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="9 7 12 10 15 7" />
      <polyline points="9 17 12 14 15 17" />
    </svg>
  )
}

export function IconTextVerticalBottom({ size = 13, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="19" x2="19" y2="19" />
      <line x1="12" y1="5" x2="12" y2="15" />
      <polyline points="8.5 11.5 12 15 15.5 11.5" />
    </svg>
  )
}

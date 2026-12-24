export const GRID_PAGE_SIZE = 20

export function scrollOrbitToTop() {
  const scroller = document.querySelector('.orbit-page.has-topbar > .pagebody.orbit-wide') || document.querySelector('.orbit-page')
  if (scroller) scroller.scrollTop = 0
}

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const out: Array<number | 'ellipsis'> = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(total - 1, current + 1)
  if (start > 2) out.push('ellipsis')
  for (let p = start; p <= end; p++) out.push(p)
  if (end < total - 1) out.push('ellipsis')
  out.push(total)
  return out
}

export function OrbitPagination({
  page,
  totalPages,
  totalItems,
  pageSize = GRID_PAGE_SIZE,
  disabled = false,
  onChange,
}: {
  page: number
  totalPages: number
  totalItems?: number
  pageSize?: number
  disabled?: boolean
  onChange: (nextPage: number) => void
}) {
  if (totalPages <= 1) return null
  const rangeStart = (page - 1) * pageSize + 1
  const rangeEnd = totalItems && totalItems > 0 ? Math.min(page * pageSize, totalItems) : page * pageSize
  const pages = buildPageNumbers(page, totalPages)

  return (
    <nav className="orbit-pager" aria-label="Pagination">
      <span className="orbit-pager-info">
        {totalItems && totalItems > 0
          ? `Showing ${rangeStart}–${rangeEnd} of ${totalItems}`
          : `Page ${page} of ${totalPages}`}
      </span>
      <div className="orbit-pager-controls">
        <button
          type="button"
          className="orbit-pager-btn"
          disabled={disabled || page <= 1}
          onClick={() => onChange(page - 1)}
        >
          Prev
        </button>
        {pages.map((entry, idx) =>
          entry === 'ellipsis' ? (
            <span key={`e-${idx}`} className="orbit-pager-ellipsis">
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              className={`orbit-pager-btn${entry === page ? ' on' : ''}`}
              disabled={disabled && entry !== page}
              aria-current={entry === page ? 'page' : undefined}
              onClick={() => {
                if (entry !== page) onChange(entry)
              }}
            >
              {entry}
            </button>
          ),
        )}
        <button
          type="button"
          className="orbit-pager-btn"
          disabled={disabled || page >= totalPages}
          onClick={() => onChange(page + 1)}
        >
          Next
        </button>
      </div>
    </nav>
  )
}

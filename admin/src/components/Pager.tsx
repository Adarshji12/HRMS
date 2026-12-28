/* Client-side paging for lists the page already holds in full: the same footer as
 * CRM → My Leads ("1–25 of 120", rows per page, ‹ page ›). */
import { useEffect, useState } from 'react'

export const PAGE_SIZES = [10, 25, 50, 100]

/** Slices `rows` into pages. Pass `resetKey` (e.g. the search text and filters joined)
 *  so a new search goes back to page 1. */
export function usePaged<T>(rows: readonly T[] | null | undefined, resetKey: unknown = '') {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0])
  const total = rows?.length ?? 0
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(page, lastPage)

  useEffect(() => { setPage(1) }, [resetKey])

  const pageRows = (rows ?? []).slice((safePage - 1) * pageSize, safePage * pageSize)
  return {
    pageRows,
    pager: {
      page: safePage,
      pageSize,
      total,
      setPage,
      setPageSize: (n: number) => { setPageSize(n); setPage(1) },
    },
  }
}

export type PagerState = ReturnType<typeof usePaged>['pager']

/** English plural for the count line: company → companies, branch → branches. */
function plural(noun: string) {
  if (/series$/i.test(noun)) return noun
  if (/man$/i.test(noun)) return noun.slice(0, -3) + 'men'
  if (/[^aeiou]y$/i.test(noun)) return noun.slice(0, -1) + 'ies'
  if (/(s|x|z|ch|sh)$/i.test(noun)) return noun + 'es'
  return noun + 's'
}

export function Pager({ pager, noun = 'row', className = '' }: { pager: PagerState; noun?: string; className?: string }) {
  const { page, pageSize, total, setPage, setPageSize } = pager
  if (total === 0) return null
  const lastPage = Math.max(1, Math.ceil(total / pageSize))
  const first = (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, total)
  return (
    <div className={`app-pager ${className}`}>
      <span>{first}–{last} of {total} {total === 1 ? noun : plural(noun)}</span>
      <label className="app-pager-size">
        Rows
        <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} aria-label="Rows per page">
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <div className="app-pager-nav">
        <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">‹</button>
        <button type="button" className="is-on" aria-current="page">{page}</button>
        <button type="button" disabled={page >= lastPage} onClick={() => setPage(page + 1)} aria-label="Next page">›</button>
      </div>
    </div>
  )
}

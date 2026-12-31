'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Database, Folder, Loader2, Search, Table } from 'lucide-react'
import { API_PREFIX } from '@/lib/utils/urlUtils'
import { fetchTabs, hasTabs, missing, tabUrl, type Tab } from '@/lib/api/tabs'

/** Whether the server serves a Lance namespace catalog rather than a file system. */
export function isCatalogMode(): boolean {
  if (typeof window === 'undefined') return false
  return (window as Window & { CATALOG?: boolean }).CATALOG === true
}

/** True after mount when the server serves a catalog. The exported pages are built without one. */
export function useCatalogMode(): boolean {
  const [catalog, setCatalog] = useState(false)
  useEffect(() => setCatalog(isCatalogMode()), [])
  return catalog
}

export const catalogTableUrl = (namespace: string, table: string) =>
  `./Table?tablePath=${encodeURIComponent(`${namespace}/${table}.lance`)}`

export const catalogNamespaceUrl = (namespace: string) =>
  `./DB?dbPath=${encodeURIComponent(namespace)}`

/** The SQL editor with no table open, in a namespace when one is given. */
export const catalogQueryUrl = (namespace?: string) =>
  namespace ? `./Query?namespace=${encodeURIComponent(namespace)}` : './Query'

interface Details {
  name: string
  cnt_rows: number | null
  cnt_columns: number | null
  version?: number | null
  updated?: number | null
  media?: boolean | null
}

interface Sort {
  key: string
  order: 1 | -1
}

const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const clock = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function when(seconds: number): string {
  const date = new Date(seconds * 1000)
  const year = date.getFullYear() === new Date().getFullYear() ? '' : ` ${date.getFullYear()}`
  return `${day.format(date)}${year}, ${clock.format(date)}`
}

/** Rows without a value go last, whichever way the rest are ordered. */
function ordered<Row>(rows: Row[], sort: Sort, value: (row: Row, key: string) => string | number | undefined): Row[] {
  return [...rows].sort((a, b) => {
    const left = value(a, sort.key)
    const right = value(b, sort.key)
    if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined)
    if (typeof left === 'string' || typeof right === 'string') return sort.order * String(left).localeCompare(String(right))
    return sort.order * (left - right)
  })
}

function Headings({
  columns,
  sort,
  onSort,
  className,
}: {
  columns: [key: string, label: string][]
  sort: Sort
  onSort: (sort: Sort) => void
  className: string
}) {
  return (
    <div className={`${className} border-b text-xs text-muted-foreground`}>
      {columns.map(([key, label], index) => (
        <button
          key={key}
          type="button"
          className={`hover:text-foreground ${index ? 'text-right' : 'text-left'}`}
          // A name starts ascending, a number or a time with the largest first.
          onClick={() => onSort({ key, order: key === sort.key ? (-sort.order as 1 | -1) : index ? -1 : 1 })}
        >
          {label}
          {key === sort.key ? (sort.order === 1 ? ' ↑' : ' ↓') : ''}
        </button>
      ))}
    </div>
  )
}

const TABLE_ROW = 'grid grid-cols-[minmax(0,1fr)_6rem_5rem_5rem_11rem_5rem] items-center gap-3 px-4 py-2'

/**
 * The catalog: its namespaces on the left, the chosen one's tables on the right with their rows, columns,
 * version and last commit. Both lists sort, and one filter narrows both by name. `current` marks the open table.
 * With `onUse` it picks a namespace for a page that stays open: a button hands the chosen one over, and its
 * links open in a new tab.
 */
export default function CatalogBrowser({ current, onUse }: { current?: string; onUse?: (namespace: string) => void }) {
  const [tables, setTables] = useState<Record<string, string[]> | null>(null)
  const [details, setDetails] = useState<Record<string, Record<string, Details> | null>>({})
  const [error, setError] = useState<string | null>(null)
  // The host application's tabs. A namespace offers the ones whose tables it has.
  const [tabs, setTabs] = useState<Tab[]>([])
  useEffect(() => {
    if (hasTabs()) fetchTabs().then(setTabs).catch((failure) => console.error(failure))
  }, [])
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<string | null>(() => {
    if (current?.includes('/')) return current.slice(0, current.lastIndexOf('/'))
    return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('namespace')
  })
  const [namespaceSort, setNamespaceSort] = useState<Sort>({ key: 'updated', order: -1 })
  const [tableSort, setTableSort] = useState<Sort>({ key: 'updated', order: -1 })
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    const load = async () => {
      const response = await fetch(`${API_PREFIX}/catalog`)
      const names: Record<string, string[]> = await response.json()
      if (!response.ok) throw new Error((names as { error?: string }).error || 'Failed to load the catalog')
      if (!live) return
      setTables(names)
      // Each namespace's details arrive on their own. The chosen one is asked for first.
      const first = Object.keys(names).sort((a, b) => Number(b === chosen) - Number(a === chosen))
      for (const namespace of first) {
        fetch(`${API_PREFIX}/lance/list-tables?dbPath=${encodeURIComponent(namespace)}`)
          .then((listed) => (listed.ok ? listed.json() : Promise.reject(new Error(listed.statusText))))
          .then((listed: Details[]) => Object.fromEntries(listed.map((table) => [table.name, table])))
          .catch(() => null)
          .then((found) => live && setDetails((known) => ({ ...known, [namespace]: found })))
      }
    }
    load().catch((err) => live && setError(err instanceof Error ? err.message : String(err)))
    return () => {
      live = false
    }
    // The catalog loads once. A namespace chosen later needs no second load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.target instanceof HTMLInputElement) return
      if ((event.target as HTMLElement | null)?.closest?.('[contenteditable=true]')) return
      event.preventDefault()
      input.current?.focus()
    }
    document.addEventListener('keydown', focus)
    return () => document.removeEventListener('keydown', focus)
  }, [])

  const loaded = tables !== null && Object.keys(tables).every((namespace) => namespace in details)

  // The newest commit in a namespace, and the table that made it.
  const latest = useMemo(() => {
    const found: Record<string, Details | undefined> = {}
    for (const [namespace, known] of Object.entries(details))
      found[namespace] = newest(Object.values(known ?? {}))
    return found
  }, [details])

  const terms = search.toLowerCase().trim().split(/\s+/)
  const matches = (name: string) => terms.every((term) => name.toLowerCase().includes(term))
  const shown = (namespace: string) => (tables?.[namespace] ?? []).filter((name) => matches(`${namespace} ${name}`))

  const namespaces = useMemo(() => {
    const names = Object.keys(tables ?? {})
    // Commit times arrive one namespace at a time. Hold the list in name order until all are in, so it moves once.
    const sort: Sort = namespaceSort.key === 'updated' && !loaded ? { key: 'namespace', order: 1 } : namespaceSort
    return ordered(names, sort, (namespace, key) => (key === 'namespace' ? namespace : latest[namespace]?.updated ?? undefined))
  }, [tables, latest, loaded, namespaceSort])

  if (error) {
    return (
      <div className="flex items-center gap-2 p-4 text-destructive">
        <AlertCircle className="h-4 w-4" />
        <span className="text-sm">{error}</span>
      </div>
    )
  }
  if (!tables) {
    return (
      <div className="flex items-center gap-2 p-4 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span className="text-sm">Loading the catalog...</span>
      </div>
    )
  }

  const visible = namespaces.filter((namespace) => matches(namespace) || shown(namespace).length > 0)
  // With nothing chosen, the most recently changed namespace opens, once that is known.
  const selected = visible.find((namespace) => namespace === chosen) ?? (chosen || loaded ? visible[0] : undefined)
  const known = selected ? details[selected] : undefined
  const rows = selected
    ? ordered(shown(selected), tableSort, (name, key) => {
        const info = known?.[name]
        if (key === 'table') return name
        const value = { rows: info?.cnt_rows, columns: info?.cnt_columns, version: info?.version, updated: info?.updated }[key]
        return value ?? undefined
      })
    : []
  const target = onUse ? '_blank' : undefined
  const choose = (namespace: string) => {
    setChosen(namespace)
    // The home page keeps the choice in its address. A dialog over another page leaves the address alone.
    if (!current && !onUse) window.history.replaceState(null, '', `?namespace=${encodeURIComponent(namespace)}`)
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-lg border bg-background text-sm">
      <header className="flex items-center gap-3 border-b px-4 py-2">
        <Database className="h-4 w-4 text-muted-foreground" />
        <h1 className="font-semibold">Catalog</h1>
        <span className="text-xs text-muted-foreground">
          {Object.keys(tables).length} namespaces · {Object.values(tables).reduce((sum, names) => sum + names.length, 0)}{' '}
          tables
        </span>
        {!loaded && (
          <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" />
            Loading the latest updates...
          </span>
        )}
      </header>
      <label className="flex items-center gap-2 border-b px-4 py-2">
        <Search className="h-4 w-4 text-muted-foreground" />
        <input
          ref={input}
          type="search"
          className="flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          placeholder="Search namespaces and tables"
          aria-label="Search namespaces and tables"
          autoComplete="off"
          autoFocus
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !search.trim() || !selected) return
            if (onUse) onUse(selected)
            else if (rows[0]) window.location.assign(catalogTableUrl(selected, rows[0]))
          }}
        />
        <kbd className="rounded border px-1 text-xs text-muted-foreground">/</kbd>
      </label>
      <div className="flex min-h-0 flex-1">
        <aside aria-label="Namespaces" className="flex w-80 shrink-0 flex-col overflow-auto border-r">
          <Headings
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-2"
            columns={[
              ['namespace', 'Namespace'],
              ['updated', 'Updated'],
            ]}
            sort={namespaceSort}
            onSort={setNamespaceSort}
          />
          {visible.map((namespace) => {
            const last = latest[namespace]
            return (
              <button
                key={namespace}
                type="button"
                aria-current={namespace === selected}
                onClick={() => choose(namespace)}
                onDoubleClick={() => onUse?.(namespace)}
                className={`flex items-center gap-3 px-4 py-2 text-left hover:bg-accent ${
                  namespace === selected ? 'bg-accent' : ''
                }`}
              >
                <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate font-medium">{namespace}</strong>
                  <small className="block truncate text-xs text-muted-foreground">
                    {last?.updated
                      ? `${when(last.updated)} · ${last.name} v${last.version}`
                      : namespace in details
                        ? details[namespace]
                          ? 'No commits'
                          : 'Update unavailable'
                        : ' '}
                  </small>
                </span>
                <span className="text-xs text-muted-foreground">{tables[namespace].length}</span>
              </button>
            )
          })}
        </aside>
        <section aria-label="Tables" className="flex min-w-0 flex-1 flex-col overflow-auto">
          {!selected && (
            <p className="p-4 text-muted-foreground">
              {visible.length ? 'Loading the latest updates...' : 'No matches. Try another namespace or table name.'}
            </p>
          )}
          {selected && (
            <>
              <h2 className="flex items-baseline gap-4 px-4 pt-3 pb-1 text-base font-semibold">
                {selected}
                {onUse ? (
                  <button
                    type="button"
                    className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                    onClick={() => onUse(selected)}
                  >
                    Use this namespace
                  </button>
                ) : (
                  <a className="text-xs font-normal text-primary hover:underline" href={catalogQueryUrl(selected)}>
                    Write SQL
                  </a>
                )}
                {!onUse &&
                  tabs
                    .filter((tab) => !missing(tab, tables[selected]).length)
                    .map((tab) => (
                      <a
                        key={tab.name}
                        className="text-xs font-normal text-primary hover:underline"
                        href={tabUrl(tab.name, selected)}
                      >
                        {tab.label}
                      </a>
                    ))}
                <a
                  className="text-xs font-normal text-primary hover:underline"
                  href={catalogNamespaceUrl(selected)}
                  target={target}
                >
                  Versions, indices and previews
                </a>
              </h2>
              <Headings
                className={TABLE_ROW}
                columns={[
                  ['table', 'Table'],
                  ['rows', 'Rows'],
                  ['columns', 'Columns'],
                  ['version', 'Version'],
                  ['updated', 'Updated'],
                ]}
                sort={tableSort}
                onSort={setTableSort}
              />
              {rows.map((name) => {
                const info = known?.[name]
                const open = `${selected}/${name}.lance` === current
                return (
                  <div key={name} data-table={name} className={`${TABLE_ROW} hover:bg-accent`}>
                    <a
                      className="flex min-w-0 items-center gap-2 hover:underline"
                      href={catalogTableUrl(selected, name)}
                      target={target}
                      aria-current={open ? 'page' : undefined}
                    >
                      <Table className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <strong className={`truncate ${open ? 'font-bold' : 'font-medium'}`}>{name}</strong>
                    </a>
                    <span className="text-right tabular-nums">{info?.cnt_rows?.toLocaleString() ?? '—'}</span>
                    <span className="text-right tabular-nums">{info?.cnt_columns ?? '—'}</span>
                    <span className="text-right tabular-nums">{info?.version != null ? `v${info.version}` : '—'}</span>
                    <time className="text-right tabular-nums text-muted-foreground">
                      {info?.updated ? when(info.updated) : '—'}
                    </time>
                    {info?.media && info.cnt_rows ? (
                      <a
                        className="text-right text-xs text-primary hover:underline"
                        href={`${catalogTableUrl(selected, name)}&activeTab=Gallery`}
                        target={target}
                        aria-label={`Open ${name} gallery`}
                      >
                        Gallery
                      </a>
                    ) : (
                      <span />
                    )}
                  </div>
                )
              })}
              {tables[selected].length === 0 && <p className="p-4 text-muted-foreground">No tables in this namespace.</p>}
              {known === null && (
                <p role="status" className="p-4 text-muted-foreground">
                  Table details unavailable. You can still open a table.
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}

function newest(found: Details[]): Details | undefined {
  let last: Details | undefined
  for (const table of found) if (table.updated && (!last?.updated || table.updated > last.updated)) last = table
  return last
}

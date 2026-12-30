'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import { useAppSelector } from '@/lib/hooks'
import NavbarSkeleton from '@/components/layout/NavbarSkeleton'
import SqlQueryPanel from '@/components/sql/SqlQueryPanel'
import TableUrlParamsProvider from '@/components/providers/TableUrlParamsProvider'
import { catalogQueryUrl, catalogTableUrl } from '@/components/catalog/CatalogBrowser'
import { API_PREFIX } from '@/lib/utils/urlUtils'

const SELECT = 'h-8 rounded-md border border-input bg-transparent px-2 text-sm'

/** The SQL editor over a whole catalog: no table is open, and a namespace is chosen for engines that need one. */
function QueryPageInner() {
  const namespace = useAppSelector((state) => state.ui.namespace)
  const [tables, setTables] = useState<Record<string, string[]>>({})

  useEffect(() => {
    document.title = namespace ? `Query ${namespace} - SmooSense` : 'Query - SmooSense'
  }, [namespace])

  useEffect(() => {
    fetch(`${API_PREFIX}/catalog`)
      .then((response) => (response.ok ? response.json() : {}))
      .then(setTables)
      .catch((error) => console.error(error))
  }, [])

  // Each table's columns, for the editor to offer. The names alone arrive first.
  const [columns, setColumns] = useState<Record<string, string[]>>({})
  useEffect(() => {
    setColumns({})
    if (!namespace) return
    let current = true
    fetch(`${API_PREFIX}/lance/list-tables?dbPath=${encodeURIComponent(namespace)}`)
      .then((response) => (response.ok ? response.json() : []))
      .then((listed: { name: string; columns: string[] | null }[]) => {
        if (current) setColumns(Object.fromEntries(listed.map((table) => [table.name, table.columns ?? []])))
      })
      .catch((error) => console.error(error))
    return () => {
      current = false
    }
  }, [namespace])
  const readable = useMemo(
    () => Object.fromEntries(((namespace && tables[namespace]) || []).map((name) => [name, columns[name] ?? []])),
    [namespace, tables, columns],
  )

  // The address holds the namespace, so a reload and the return from signing in keep it.
  const choose = (next: string) => window.location.assign(catalogQueryUrl(next))

  const picker = (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Namespace</span>
      <select
        className={SELECT}
        aria-label="Namespace"
        value={namespace ?? ''}
        onChange={(event) => choose(event.target.value)}
      >
        <option value="">Choose...</option>
        {Object.keys(tables).map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <div className="h-screen flex flex-col bg-background">
      <NavbarSkeleton tabList={picker} />
      {namespace && tables[namespace] && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1 text-xs">
          <span className="text-muted-foreground">Tables</span>
          {tables[namespace].map((name) => (
            <a
              key={name}
              className="hover:underline"
              href={catalogTableUrl(namespace, name)}
              target="_blank"
              title={columns[name]?.join(', ')}
            >
              {name}
            </a>
          ))}
        </div>
      )}
      <main className="flex-1 min-h-0">
        <SqlQueryPanel tables={readable} />
      </main>
    </div>
  )
}

export default function Query() {
  return (
    <Suspense fallback={null}>
      <TableUrlParamsProvider>
        <QueryPageInner />
      </TableUrlParamsProvider>
    </Suspense>
  )
}

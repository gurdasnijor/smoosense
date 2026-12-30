'use client'

import { Suspense, useEffect, useState } from 'react'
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
            <a key={name} className="hover:underline" href={catalogTableUrl(namespace, name)} target="_blank">
              {name}
            </a>
          ))}
        </div>
      )}
      <main className="flex-1 min-h-0">
        <SqlQueryPanel tables={(namespace && tables[namespace]) || undefined} />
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

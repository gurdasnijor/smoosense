'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import { Database } from 'lucide-react'
import { useAppDispatch, useAppSelector } from '@/lib/hooks'
import { setBatchUISettings } from '@/lib/features/ui/uiSlice'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import NavbarSkeleton from '@/components/layout/NavbarSkeleton'
import SqlQueryPanel from '@/components/sql/SqlQueryPanel'
import TableUrlParamsProvider from '@/components/providers/TableUrlParamsProvider'
import CatalogBrowser, { catalogTableUrl } from '@/components/catalog/CatalogBrowser'
import { API_PREFIX } from '@/lib/utils/urlUtils'

/** The SQL editor over a whole catalog: no table is open, and a namespace is chosen for engines that need one. */
function QueryPageInner() {
  const namespace = useAppSelector((state) => state.ui.namespace)
  const dispatch = useAppDispatch()
  const [tables, setTables] = useState<Record<string, string[]>>({})
  const [picking, setPicking] = useState(false)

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

  // The address holds the namespace, so a reload and the return from signing in keep it. The statement stays.
  const choose = (next: string) => {
    window.history.replaceState(null, '', `?namespace=${encodeURIComponent(next)}`)
    dispatch(setBatchUISettings({ namespace: next }))
    setPicking(false)
  }

  const picker = (
    <>
      <button
        type="button"
        className="flex h-8 items-center gap-2 rounded-md border border-input px-3 text-sm hover:bg-accent"
        onClick={() => setPicking(true)}
      >
        <Database className="h-4 w-4 text-muted-foreground" />
        <span className="text-muted-foreground">Namespace</span>
        <strong className="font-medium">{namespace ?? 'Choose...'}</strong>
      </button>
      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent
          className="flex max-w-none flex-col gap-3 p-4"
          style={{ width: '90vw', height: '85vh' }}
          aria-describedby={undefined}
        >
          <DialogTitle className="text-base">Choose a namespace</DialogTitle>
          <div className="min-h-0 flex-1">
            <CatalogBrowser onUse={choose} />
          </div>
        </DialogContent>
      </Dialog>
    </>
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

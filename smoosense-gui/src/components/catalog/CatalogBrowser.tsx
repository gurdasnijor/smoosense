'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, Database, Loader2, Table, Terminal } from 'lucide-react'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { API_PREFIX } from '@/lib/utils/urlUtils'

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

/** Every namespace and table of the catalog, with a filter. */
export default function CatalogBrowser({ current }: { current?: string }) {
  const [tables, setTables] = useState<Record<string, string[]> | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch(`${API_PREFIX}/catalog`)
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Failed to load the catalog')
        setTables(data)
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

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

  return (
    <Command className="h-full w-full rounded-lg border">
      <CommandInput placeholder="Find a table..." autoFocus />
      <CommandList className="max-h-none flex-1">
        <CommandEmpty>No table matches.</CommandEmpty>
        {Object.entries(tables).map(([namespace, names]) => (
          <CommandGroup key={namespace} heading={namespace}>
            <CommandItem
              value={namespace}
              onSelect={() => window.location.assign(catalogNamespaceUrl(namespace))}
            >
              <Database className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">
                {names.length} {names.length === 1 ? 'table' : 'tables'}: versions, indices and previews
              </span>
            </CommandItem>
            <CommandItem
              value={`${namespace} sql`}
              onSelect={() => window.location.assign(catalogQueryUrl(namespace))}
            >
              <Terminal className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">Write SQL in {namespace}</span>
            </CommandItem>
            {names.map((name) => (
              <CommandItem
                key={name}
                value={`${namespace}/${name}`}
                onSelect={() => window.location.assign(catalogTableUrl(namespace, name))}
              >
                <Table className="h-4 w-4 text-muted-foreground" />
                <span className={`${namespace}/${name}.lance` === current ? 'font-semibold' : ''}>
                  {name}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}

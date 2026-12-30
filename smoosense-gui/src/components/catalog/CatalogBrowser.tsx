'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, Database, Loader2, Table } from 'lucide-react'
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

/**
 * The catalog's datasets, one row each. A row opens the dataset's page: its tables, their sizes and previews.
 * The filter matches a dataset by its tables' names too. With a table open, that dataset's tables come first.
 */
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

  const open = current?.includes('/') ? current.slice(0, current.lastIndexOf('/')) : null

  return (
    <Command
      className="h-full w-full rounded-lg border"
      // Names are matched as written: the default also matches letters scattered through a name.
      filter={(value, search, keywords) =>
        [value, ...(keywords ?? [])].some((name) => name.toLowerCase().includes(search.toLowerCase())) ? 1 : 0
      }
    >
      <CommandInput placeholder="Find a dataset or a table..." autoFocus />
      <CommandList className="max-h-none flex-1">
        <CommandEmpty>No dataset or table matches.</CommandEmpty>
        {open && tables[open] && (
          <CommandGroup heading={open}>
            {tables[open].map((name) => (
              <CommandItem
                key={name}
                value={`${open}/${name}`}
                onSelect={() => window.location.assign(catalogTableUrl(open, name))}
              >
                <Table className="h-4 w-4 text-muted-foreground" />
                <span className={`${open}/${name}.lance` === current ? 'font-semibold' : ''}>{name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Datasets">
          {Object.entries(tables).map(([namespace, names]) => (
            <CommandItem
              key={namespace}
              value={namespace}
              keywords={names}
              onSelect={() => window.location.assign(catalogNamespaceUrl(namespace))}
            >
              <Database className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="shrink-0 font-medium">{namespace}</span>
              <span className="truncate text-xs text-muted-foreground">{names.join(', ')}</span>
              <a
                className="ml-auto shrink-0 text-xs text-primary hover:underline"
                href={catalogQueryUrl(namespace)}
                onClick={(event) => event.stopPropagation()}
              >
                Write SQL
              </a>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

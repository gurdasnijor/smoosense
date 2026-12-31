import { API_PREFIX } from '@/lib/utils/urlUtils'
import type { FieldValue } from './engines'

/** A page of the host application's, shown inside the viewer. */
export interface Tab {
  name: string
  label: string
  /** Offered on a namespace that has all of these, and on every namespace when there are none. */
  tables: string[]
}

/** What a tab's module is handed besides the element it draws in. */
export interface TabViewer {
  /** The namespace the tab is open on. */
  namespace: string
  /** The rows of one DuckDB SELECT over the namespace's tables, keyed by column. */
  query: (sql: string) => Promise<Record<string, unknown>[]>
  /**
   * Run an action of an engine and wait for its output. The caller names the run, and
   * submitting a name again follows that run instead of starting another, so a tab that
   * keeps the name can pick its run up after a reload. A visitor who is not signed in is
   * offered sign-in by the viewer, and the call fails with an error named SignInRequired.
   */
  run: (
    engine: string,
    id: string,
    call: { action: string; sql?: string; args?: Record<string, FieldValue> },
  ) => Promise<Record<string, unknown>>
}

/** A tab's index.js. What it returns is called when the tab closes. */
export interface TabModule {
  default: (root: HTMLElement, viewer: TabViewer) => void | (() => void)
}

export function hasTabs(): boolean {
  if (typeof window === 'undefined') return false
  return (window as Window & { TABS?: boolean }).TABS === true
}

export async function fetchTabs(): Promise<Tab[]> {
  const response = await fetch(`${API_PREFIX}/tabs`)
  if (!response.ok) throw new Error('Failed to load the tabs')
  return response.json()
}

/** Which of a namespace's tables a tab needs and the namespace lacks. */
export const missing = (tab: Tab, tables: string[]) => tab.tables.filter((name) => !tables.includes(name))

export const tabUrl = (tab: string, namespace?: string | null) =>
  `./Tab?name=${encodeURIComponent(tab)}${namespace ? `&namespace=${encodeURIComponent(namespace)}` : ''}`

/** The host's module, from the folder the viewer serves for the tab. The bundler leaves this import alone. */
export const loadTab = (name: string): Promise<TabModule> =>
  import(/* webpackIgnore: true */ new URL(`./tabs/${encodeURIComponent(name)}/index.js`, document.baseURI).href)

import type { ComponentType } from 'react'
import { API_PREFIX } from '@/lib/utils/urlUtils'
import { provideKit } from '@/kit'
import type { TabProps, TabViewer } from '../../../public/kit/index'

/** A page of the host application's, shown inside the viewer. */
export interface Tab {
  name: string
  label: string
  /** Offered on a namespace that has all of these, and on every namespace when there are none. */
  tables: string[]
}

export type { TabViewer }

/** A tab's index.js: the component the viewer renders under its navigation. */
export interface TabModule {
  default: ComponentType<TabProps>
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

/**
 * The host's module, from the folder the viewer serves for the tab. The bundler leaves this
 * import alone, and the page's import map gives the module the viewer's React and kit.
 */
export const loadTab = (name: string): Promise<TabModule> => {
  provideKit()
  return import(/* webpackIgnore: true */ new URL(`./tabs/${encodeURIComponent(name)}/index.js`, document.baseURI).href)
}

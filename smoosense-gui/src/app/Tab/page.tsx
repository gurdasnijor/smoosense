'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useAppDispatch } from '@/lib/hooks'
import NavbarSkeleton from '@/components/layout/NavbarSkeleton'
import CatalogButton from '@/components/catalog/CatalogButton'
import { executeQuery } from '@/lib/api/queries'
import { finishEngineRun, SignInRequired } from '@/lib/api/engines'
import { fetchTabs, loadTab, missing, tabUrl, type Tab, type TabModule, type TabViewer } from '@/lib/api/tabs'
import { API_PREFIX } from '@/lib/utils/urlUtils'

/** A tab of the host application's: the viewer's navigation over a component the host supplies. */
function TabPageInner() {
  const params = useSearchParams()
  const name = params.get('name')
  const namespace = params.get('namespace')
  const dispatch = useAppDispatch()
  const [tab, setTab] = useState<Tab | null>(null)
  const [tables, setTables] = useState<Record<string, string[]> | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [signIn, setSignIn] = useState(false)
  const [Content, setContent] = useState<TabModule['default'] | null>(null)

  useEffect(() => {
    fetchTabs()
      .then((tabs) => {
        const found = tabs.find((candidate) => candidate.name === name)
        if (found) setTab(found)
        else setProblem(`This viewer has no tab named ${name}.`)
      })
      .catch((error) => setProblem(error.message))
    fetch(`${API_PREFIX}/catalog`)
      .then((response) => (response.ok ? response.json() : {}))
      .then(setTables)
      .catch((error) => setProblem(error.message))
  }, [name])

  useEffect(() => {
    if (tab) document.title = namespace ? `${tab.label} ${namespace} - SmooSense` : `${tab.label} - SmooSense`
  }, [tab, namespace])

  const lacks = tab && namespace && tables ? missing(tab, tables[namespace] ?? []) : null
  const ready = Boolean(tab && namespace && lacks && lacks.length === 0)

  const viewer = useMemo<TabViewer | null>(() => {
    if (!tab || !namespace) return null
    return {
      namespace,
      query: async (sql) => {
        const result = await executeQuery(sql, `tab:${tab.name}`, dispatch, namespace)
        if (result.status === 'error' || result.error) throw new Error(result.error || 'The query failed')
        return result.rows.map((row) => Object.fromEntries(result.column_names.map((column, i) => [column, row[i]])))
      },
      run: async (engine, id, call) => {
        try {
          const output = await finishEngineRun(engine, id, { table: null, namespace, args: {}, ...call })
          setSignIn(false)
          return output
        } catch (error) {
          if (error instanceof SignInRequired) {
            error.name = 'SignInRequired'
            setSignIn(true)
          }
          throw error
        }
      },
    }
  }, [tab, namespace, dispatch])

  useEffect(() => {
    if (!tab || !ready) return
    let open = true
    loadTab(tab.name)
      // A component is a function, which a state setter would call.
      .then((module) => open && setContent(() => module.default))
      .catch((error) => open && setProblem(`${tab.label} could not be loaded: ${error.message}`))
    return () => {
      open = false
      setContent(null)
    }
  }, [tab, ready])

  const picker = (
    <CatalogButton
      title="Choose a namespace"
      onUse={(next) => window.location.assign(tabUrl(name ?? '', next))}
    >
      {namespace ? (
        <strong className="truncate font-medium">{namespace}</strong>
      ) : (
        <span className="text-muted-foreground">Choose a namespace</span>
      )}
    </CatalogButton>
  )

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <NavbarSkeleton
        lead={
          <>
            {picker}
            {tab && <span className="shrink-0 whitespace-nowrap font-medium">{tab.label}</span>}
          </>
        }
      />
      {signIn && (
        <p role="alert" className="flex items-center gap-3 border-b bg-muted px-4 py-2 text-sm">
          Sign in to run this.
          <a
            className="font-medium text-primary hover:underline"
            href="/auth/login"
            // The address holds what the tab keeps, so signing in returns to it.
            onClick={(event) => {
              const here = window.location.pathname + window.location.search + window.location.hash
              event.currentTarget.href = `/auth/login?next=${encodeURIComponent(here)}`
            }}
          >
            Sign in
          </a>
        </p>
      )}
      {problem && (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {problem}
        </p>
      )}
      {tab && lacks && lacks.length > 0 && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {tab.label} reads {tab.tables.join(', ')}. {namespace} has no {lacks.join(', ')}.
        </p>
      )}
      <main className="min-w-0 flex-1">
        {/* A plain block of the page's width, whatever the tab's own styles do to it. */}
        <div>{Content && viewer && ready && <Content viewer={viewer} />}</div>
      </main>
    </div>
  )
}

export default function TabPage() {
  return (
    <Suspense fallback={null}>
      <TabPageInner />
    </Suspense>
  )
}

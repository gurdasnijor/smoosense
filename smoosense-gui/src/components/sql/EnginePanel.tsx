'use client'

import { v4 as uuid } from 'uuid'
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import _ from 'lodash'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import BasicAGTable from '@/components/common/BasicAGTable'
import JsonBox from '@/components/ui/JsonBox'
import { CLS } from '@/lib/utils/styles'
import { API_PREFIX } from '@/lib/utils/urlUtils'
import { useAppSelector } from '@/lib/hooks'
import {
  fetchEngineRun,
  keepDraft,
  SignInRequired,
  submitEngineRun,
  type Engine,
  type EngineAction,
  type EngineField,
  type EngineRun,
  type FieldValue,
} from '@/lib/api/engines'

/** The keys that run the editor's statement. */
export const SHORTCUT = 'Cmd+Enter or Ctrl+Enter'
const SAVED_RUN = 'smoosense.engineRun'
const SELECT = 'h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm'

/** Where the editor is: a catalog table and its namespace, or the Query page's namespace alone. */
function useOpen() {
  const tablePath = useAppSelector((state) => state.ui.tablePath)
  const chosen = useAppSelector((state) => state.ui.namespace)
  const table = tablePath?.endsWith('.lance') ? tablePath.slice(0, -'.lance'.length) : null
  const namespace = table?.includes('/') ? table.slice(0, table.lastIndexOf('/')) : chosen
  return { tablePath, table, namespace }
}

/** The run in flight or last finished, kept across reloads until another starts. */
export function useEngineRun(engine: Engine | null) {
  const { tablePath, table, namespace } = useOpen()
  const [run, setRun] = useState<EngineRun | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [busy, setBusy] = useState(false)
  const polling = useRef(0)

  const follow = useCallback(async (name: string, id: string) => {
    const turn = ++polling.current
    setBusy(true)
    try {
      for (;;) {
        const state = await fetchEngineRun(name, id)
        if (turn !== polling.current) return
        // The server forgets runs when it restarts.
        if (!state) throw new Error('The server no longer has this run. Check its table before running it again.')
        setRun(state)
        if (state.status !== 'RUNNING') return
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    } catch (err) {
      if (turn === polling.current) setError(err instanceof Error ? err : new Error(String(err)))
    } finally {
      if (turn === polling.current) setBusy(false)
    }
  }, [])

  useEffect(() => {
    polling.current++
    setRun(null)
    setError(null)
    setBusy(false)
    if (!engine) return
    const saved = JSON.parse(sessionStorage.getItem(SAVED_RUN) || 'null')
    if (saved?.engine === engine.name && saved?.tablePath === tablePath && saved?.namespace === namespace)
      void follow(engine.name, saved.id)
  }, [engine, tablePath, namespace, follow])

  const start = useCallback(
    async (action: EngineAction, sql: string, args: Record<string, FieldValue>) => {
      if (!engine) return
      // `crypto.randomUUID` is missing on a page served over plain HTTP.
      const id = uuid()
      setError(null)
      setRun(null)
      setBusy(true)
      try {
        await submitEngineRun(engine.name, id, {
          action: action.name,
          table,
          namespace,
          ...(action.sql ? { sql } : {}),
          args,
        })
        sessionStorage.setItem(SAVED_RUN, JSON.stringify({ engine: engine.name, tablePath, namespace, id }))
        await follow(engine.name, id)
      } catch (err) {
        setError(err instanceof Error ? err : new Error(String(err)))
        setBusy(false)
      }
    },
    [engine, tablePath, table, namespace, follow],
  )

  return { run, error, busy, start }
}

function FieldInput({
  field,
  namespace,
  value,
  onChange,
}: {
  field: EngineField
  namespace: string | null
  value: FieldValue | undefined
  onChange: (value: FieldValue | undefined) => void
}) {
  const [choices, setChoices] = useState<{ label: string; value: FieldValue }[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (field.type !== 'table' && field.type !== 'row') return
    let current = true
    const load = async () => {
      if (!namespace) throw new Error('Choose a namespace first')
      if (field.type === 'table') {
        const response = await fetch(`${API_PREFIX}/catalog`)
        const tables: Record<string, string[]> = await response.json()
        return (tables[namespace] ?? []).map((name) => ({ label: name, value: name }))
      }
      const response = await fetch(`${API_PREFIX}/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: (field.options ?? '').replaceAll('{namespace}', namespace) }),
      })
      const result = await response.json()
      if (result.status !== 'success') throw new Error(result.error || 'Failed to load the choices')
      return (result.rows as unknown[][]).map((row) => ({
        label: row.join(' · '),
        value: _.zipObject(result.column_names as string[], row),
      }))
    }
    load()
      .then((loaded) => {
        if (!current) return
        setChoices(loaded)
        // No default: these choose where a run writes.
        onChange(undefined)
      })
      .catch((err) => current && setProblem(err instanceof Error ? err.message : String(err)))
    return () => {
      current = false
    }
    // onChange is the dialog's setter and changes identity on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, namespace])

  if (field.type === 'text' || field.type === 'number') {
    return (
      <Input
        type={field.type}
        value={value === undefined ? '' : String(value)}
        onChange={(event) => {
          const text = event.target.value
          if (field.type === 'text') onChange(text || undefined)
          else onChange(text === '' || Number.isNaN(Number(text)) ? undefined : Number(text))
        }}
      />
    )
  }
  if (problem) return <p className="text-sm text-destructive">{problem}</p>
  if (!choices) return <p className="text-sm text-muted-foreground">Loading...</p>
  if (!choices.length) return <p className="text-sm text-muted-foreground">Nothing to choose from yet.</p>
  return (
    <select
      className={SELECT}
      value={choices.findIndex((choice) => _.isEqual(choice.value, value))}
      onChange={(event) => onChange(choices[Number(event.target.value)]?.value)}
    >
      <option value={-1} disabled>
        Choose...
      </option>
      {choices.map((choice, index) => (
        <option key={index} value={index}>
          {choice.label}
        </option>
      ))}
    </select>
  )
}

/**
 * The buttons of an engine. An action with inputs, or one that writes, asks first.
 * The editor's shortcut presses the action that takes any statements, or else the first that takes SQL,
 * and pressed again in the question it confirms.
 */
export function EngineActions({
  engine,
  sql,
  busy,
  shortcut,
  onRun,
}: {
  engine: Engine
  sql: string
  busy: boolean
  shortcut: MutableRefObject<() => void>
  onRun: (action: EngineAction, args: Record<string, FieldValue>) => void
}) {
  const [asking, setAsking] = useState<EngineAction | null>(null)
  const [args, setArgs] = useState<Record<string, FieldValue | undefined>>({})
  const { namespace } = useOpen()
  const ready = asking?.fields.every((field) => args[field.name] !== undefined) ?? false

  const choose = (action: EngineAction) => {
    if (action.fields.length || action.writes) {
      setArgs({})
      setAsking(action)
    } else onRun(action, {})
  }
  const confirm = () => {
    if (!asking || !ready) return
    onRun(asking, args as Record<string, FieldValue>)
    setAsking(null)
  }

  const primary =
    engine.actions.find((action) => action.sql === 'script') ??
    engine.actions.find((action) => action.sql !== null) ??
    null
  shortcut.current = () => {
    if (primary && !busy && !asking && sql.trim()) choose(primary)
  }

  return (
    <>
      {engine.actions.map((action) => (
        <Button
          key={action.name}
          onClick={() => choose(action)}
          disabled={busy || (action.sql !== null && !sql.trim())}
          title={[action.description, action === primary ? `(${SHORTCUT})` : ''].join(' ').trim() || undefined}
          className={`${action.sql ? CLS.BUTTON_PRIMARY : CLS.BUTTON_SECONDARY} flex items-center gap-2`}
        >
          {action.label}
          {action.fields.length || action.writes ? '…' : ''}
        </Button>
      ))}
      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        {asking && (
          <DialogContent
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') confirm()
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {asking.label}
                {namespace ? ` · ${namespace}` : ''}
              </DialogTitle>
              <DialogDescription className="whitespace-pre-line">
                {asking.description || `Run ${asking.label} with ${engine.label}?`}
              </DialogDescription>
            </DialogHeader>
            {asking.fields.map((field) => (
              <label key={field.name} className="block space-y-1 text-sm">
                <span className="font-medium">{field.label}</span>
                <FieldInput
                  field={field}
                  namespace={namespace}
                  value={args[field.name]}
                  onChange={(value) => setArgs((previous) => ({ ...previous, [field.name]: value }))}
                />
              </label>
            ))}
            <DialogFooter>
              <Button className={CLS.BUTTON_SECONDARY} onClick={() => setAsking(null)} autoFocus>
                Cancel
              </Button>
              <Button className={CLS.BUTTON_PRIMARY} disabled={!ready} title={`(${SHORTCUT})`} onClick={confirm}>
                {asking.label}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}

function useElapsed(run: EngineRun | null): string {
  const [now, setNow] = useState(() => Date.now())
  const running = run?.status === 'RUNNING'
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  if (!run) return ''
  const seconds = Math.max(0, Math.round(((run.end_ms ?? now) - run.start_ms) / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** What a run has produced so far. */
export function EngineOutput({
  engine,
  run,
  error,
  busy,
}: {
  engine: Engine
  run: EngineRun | null
  error: Error | null
  busy: boolean
}) {
  const elapsed = useElapsed(run)
  const tablePath = useAppSelector((state) => state.ui.tablePath)
  const namespace = useAppSelector((state) => state.ui.namespace)
  const sql = useAppSelector((state) => state.ui.sqlQuery)
  const label = engine.actions.find((action) => action.name === run?.action)?.label ?? run?.action
  const output = run?.output
  const rows = useMemo(() => {
    const names = output?.column_names
    const values = output?.rows
    if (!Array.isArray(names) || !Array.isArray(values)) return null
    return values.map((row) => _.zipObject(names as string[], row as unknown[]))
  }, [output])
  const texts = Object.entries(output ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].includes('\n'),
  )
  const rest = _.omit(output ?? {}, ['column_names', 'rows', 'tablePath', ...texts.map(([key]) => key)])
  const written = typeof output?.tablePath === 'string' ? output.tablePath : null

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-1 border-b border-border bg-muted/30">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
          {run ? `${label}: ${run.status.toLowerCase()}` : busy ? 'Starting...' : `${engine.label} results`}
        </h3>
        <span className="text-xs text-muted-foreground">{elapsed}</span>
      </div>
      <div className="flex-1 overflow-auto p-2 space-y-3">
        {error instanceof SignInRequired && (
          <p className="text-sm">
            <a
              className={CLS.HYPERLINK}
              href={`/auth/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
              onClick={() => keepDraft({ tablePath, namespace, engine: engine.name, sql })}
            >
              Sign in
            </a>{' '}
            to run {engine.label}.
          </p>
        )}
        {error && !(error instanceof SignInRequired) && (
          <pre className="text-xs text-destructive whitespace-pre-wrap">{error.message}</pre>
        )}
        {run?.error && (
          <div className="p-3 border border-destructive/20 rounded-lg bg-destructive/5">
            <pre className="text-xs text-destructive/80 whitespace-pre-wrap">{run.error}</pre>
          </div>
        )}
        {!run && !error && !busy && (
          <p className="text-sm text-muted-foreground">
            A run keeps going on the server if this page closes. Wait for one to finish before starting another.
          </p>
        )}
        {written && (
          <a className={CLS.HYPERLINK} href={`./Table?tablePath=${encodeURIComponent(written)}`}>
            Open {written}
          </a>
        )}
        {run?.status === 'SUCCEEDED' && (rows ? rows.length === 0 : _.isEmpty(output)) && (
          <p className="text-sm text-muted-foreground">No rows.</p>
        )}
        {rows && rows.length > 0 && (
          <div className="h-96">
            <BasicAGTable data={rows} />
          </div>
        )}
        {texts.map(([key, text]) => (
          <section key={key}>
            <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-1">{key}</h4>
            <pre className="text-xs whitespace-pre overflow-auto rounded border border-border p-2">{text}</pre>
          </section>
        ))}
        {!_.isEmpty(rest) && <JsonBox src={rest} showControls={false} />}
      </div>
    </div>
  )
}

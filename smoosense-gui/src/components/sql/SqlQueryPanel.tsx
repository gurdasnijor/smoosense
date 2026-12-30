'use client'

import React, { useState, useEffect, useMemo, useRef } from 'react'
import _ from 'lodash'
import { useAppSelector, useAppDispatch } from '@/lib/hooks'
import { setSqlQuery, setSqlResult } from '@/lib/features/ui/uiSlice'
import { executeQuery, generateSqlKey, type RowObject, type QueryResult } from '@/lib/api/queries'
import BasicAGTable from '@/components/common/BasicAGTable'
import CodeMirror, { keymap, Prec } from '@uiw/react-codemirror'
import { sql, StandardSQL } from '@codemirror/lang-sql'
import { completeFromList } from '@codemirror/autocomplete'
import { oneDark } from '@codemirror/theme-one-dark'
import { Button } from '@/components/ui/button'
import { ResizablePanels } from '@/components/ui/resizable-panels'
import { Play, Loader2 } from 'lucide-react'
import { CLS } from '@/lib/utils/styles'
import { useTheme } from 'next-themes'
import {
  fetchEngineFunctions,
  fetchEngines,
  hasEngines,
  takeDraft,
  type Engine,
  type EngineFunction,
} from '@/lib/api/engines'
import { EngineActions, EngineOutput, SHORTCUT, useEngineRun } from './EnginePanel'

const SELECT = 'h-8 rounded-md border border-input bg-transparent px-2 text-sm'
const NO_TABLES: Record<string, string[]> = {}

/** The editor and its results. `tables` are the tables the statement can read and their columns, offered as it is typed. */
export default function SqlQueryPanel({ tables = NO_TABLES }: { tables?: Record<string, string[]> }) {
  const tablePath = useAppSelector((state) => state.ui.tablePath)
  const namespace = useAppSelector((state) => state.ui.namespace)
  const queryEngine = useAppSelector((state) => state.ui.queryEngine)
  const { theme, systemTheme } = useTheme()
  const isDark = theme === 'dark' || (theme === 'system' && systemTheme === 'dark')
  const sqlQuery = useAppSelector((state) => state.ui.sqlQuery)
  const sqlResult = useAppSelector((state) => state.ui.sqlResult)
  const dispatch = useAppDispatch()
  const [isLoading, setIsLoading] = useState(false)
  const [currentResult, setCurrentResult] = useState<QueryResult | null>(null)
  const [elapsedTime, setElapsedTime] = useState(0)
  const [startTime, setStartTime] = useState<number | null>(null)

  // Engines the server offers besides DuckDB. The editor and its statement are shared.
  const [engines, setEngines] = useState<Engine[]>([])
  const [engineName, setEngineName] = useState('')
  const [functions, setFunctions] = useState<EngineFunction[]>([])
  const engine = engines.find((candidate) => candidate.name === engineName) ?? null
  // Examples show whichever engine is chosen: loading one switches to the engine it is written for.
  const offered = engines.filter((candidate) => candidate.examples.length > 0)
  const engineRun = useEngineRun(engine)

  useEffect(() => {
    if (!hasEngines()) return
    fetchEngines().then(setEngines).catch((error) => console.error(error))
  }, [])

  useEffect(() => {
    setFunctions([])
    if (!engine?.functions) return
    let current = true
    fetchEngineFunctions(engine.name)
      .then((loaded) => current && setFunctions(loaded))
      .catch((error) => console.error(error))
    return () => {
      current = false
    }
  }, [engine])

  // Each engine names tables its own way. Swap the statement only while it is still a starter.
  const starter = (candidate: Engine | null) => {
    if (!tablePath) return null
    if (!candidate) return `SELECT * FROM '${tablePath}' LIMIT 10`
    const name = tablePath.split('/').pop()?.replace(/\.lance$/, '') ?? ''
    return candidate.starter?.replaceAll('{table}', name) ?? null
  }
  const switchEngine = (name: string) => {
    const next = engines.find((candidate) => candidate.name === name) ?? null
    const replacement = starter(next)
    if (replacement && (!sqlQuery.trim() || sqlQuery === starter(engine))) dispatch(setSqlQuery(replacement))
    setEngineName(name)
  }

  // Cmd+Enter or Ctrl+Enter runs the statement. The ref holds the current way to run it,
  // so the editor is not rebuilt on every keystroke.
  const runShortcut = useRef<() => void>(() => {})
  const engineShortcut = useRef<() => void>(() => {})

  // DuckDB reads a catalog table by its path, an engine by its name in the namespace.
  // A column is offered on its own too, beside the tables that have it.
  const named = useMemo(() => {
    const owners: Record<string, string[]> = {}
    for (const [table, columns] of Object.entries(tables))
      for (const column of columns) (owners[column] ??= []).push(table)
    return {
      ...Object.fromEntries(
        Object.entries(owners).map(([column, of]) => [
          column,
          { self: { label: column, type: 'property', detail: of.join(', ') }, children: [] },
        ]),
      ),
      ...Object.fromEntries(
        Object.entries(tables).map(([name, columns]) => [
          name,
          {
            // A table comes before a column that starts the same, as after FROM.
            self: {
              label: name,
              type: 'table',
              boost: 1,
              apply: engine || !namespace ? name : `'${namespace}/${name}.lance'`,
            },
            children: columns,
          },
        ]),
      ),
    }
  }, [tables, engine, namespace])

  const extensions = useMemo(
    () => [
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              runShortcut.current()
              return true
            },
          },
        ]),
      ),
      sql({ schema: named }),
      ...(functions.length
        ? [
            StandardSQL.language.data.of({
              autocomplete: completeFromList(
                functions.map((f) => ({
                  label: f.name,
                  type: 'function',
                  detail: f.signature,
                  info: f.description || undefined,
                })),
              ),
            }),
          ]
        : []),
    ],
    [functions, named],
  )

  // Load initial results from Redux store
  useEffect(() => {
    if (sqlResult) {
      setCurrentResult(sqlResult)
    }
  }, [sqlResult])

  // Track elapsed time during query execution
  useEffect(() => {
    let interval: NodeJS.Timeout | null = null
    
    if (isLoading && startTime) {
      interval = setInterval(() => {
        setElapsedTime(Date.now() - startTime)
      }, 100) // Update every 100ms for smooth display
    }
    
    return () => {
      if (interval) {
        clearInterval(interval)
      }
    }
  }, [isLoading, startTime])

  // Transform data for BasicAGTable only when currentResult changes
  const tableData = useMemo((): RowObject[] => {
    if (!currentResult || currentResult.status !== 'success') {
      return []
    }

    return currentResult.rows.map(row => _.zipObject(currentResult.column_names, row)) as RowObject[]
  }, [currentResult])

  // Format elapsed time for display
  const formatElapsedTime = (ms: number): string => {
    if (ms < 1000) {
      return `${ms}ms`
    } else {
      return `${(ms / 1000).toFixed(1)}s`
    }
  }

  // Initialize default query when no query exists and tablePath is available
  useEffect(() => {
    if (tablePath && !sqlQuery) {
      dispatch(setSqlQuery(`SELECT * FROM '${tablePath}' LIMIT 10`))
    }
  }, [tablePath, queryEngine, sqlQuery, dispatch])

  // Back from signing in: the engine and statement the visitor left. This runs after the
  // default above, so the kept statement is the one that stays.
  useEffect(() => {
    if (!engines.length) return
    const draft = takeDraft(tablePath, namespace)
    if (!draft) return
    dispatch(setSqlQuery(draft.sql))
    setEngineName(draft.engine)
  }, [engines, tablePath, namespace, dispatch])

  const handleExecuteQuery = async () => {
    if (!sqlQuery.trim() || isLoading) return

    const queryStartTime = Date.now()
    setStartTime(queryStartTime)
    setElapsedTime(0)
    setIsLoading(true)
    // Clear previous results to show loading state
    setCurrentResult(null)

    try {
      const sqlKey = generateSqlKey('user_query')
      const result = await executeQuery(sqlQuery, sqlKey, dispatch)

      // Save to Redux store
      dispatch(setSqlResult(result))

      // Update local state with raw result
      setCurrentResult(result)
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred'
      const errorResult: QueryResult = {
        column_names: [],
        rows: [],
        runtime: 0,
        status: 'error',
        error: errorMessage
      }
      
      setCurrentResult(errorResult)
      dispatch(setSqlResult(errorResult))
    } finally {
      setIsLoading(false)
    }
  }

  runShortcut.current = engine ? () => engineShortcut.current() : () => void handleExecuteQuery()

  const sqlEditorPanel = (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1 border-b border-border bg-muted/30">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          Query with{' '}
          {engines.length > 0 && (
            <select
              className={SELECT}
              aria-label="SQL engine"
              value={engineName}
              onChange={(event) => switchEngine(event.target.value)}
            >
              <option value="">DuckDB</option>
              {engines.map((candidate) => (
                <option key={candidate.name} value={candidate.name}>
                  {candidate.label}
                </option>
              ))}
            </select>
          )}
          {engine ? (
            engine.docs && <a href={engine.docs} target="_blank" className={CLS.HYPERLINK}>SQL reference</a>
          ) : (
            <a href="https://duckdb.org/docs/stable/sql/introduction" target="_blank" className={CLS.HYPERLINK}>duckdb SQL</a>
          )}
          {offered.length > 0 && (
            <select
              className={SELECT}
              aria-label="Load an example"
              value=""
              onChange={(event) => {
                const [owner, index] = event.target.value.split(':').map(Number)
                const example = offered[owner]?.examples[index]
                if (!example) return
                dispatch(setSqlQuery(example.sql))
                setEngineName(offered[owner].name)
              }}
            >
              <option value="">Examples</option>
              {offered.map((owner, ownerIndex) => (
                <optgroup key={owner.name} label={owner.label}>
                  {owner.examples.map((example, index) => (
                    <option key={example.label} value={`${ownerIndex}:${index}`}>
                      {example.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </h3>
        <div className="flex items-center gap-2">
          {engine ? (
            <EngineActions
              engine={engine}
              sql={sqlQuery}
              busy={engineRun.busy}
              shortcut={engineShortcut}
              onRun={(action, args) => void engineRun.start(action, sqlQuery, args)}
            />
          ) : (
            <Button
              onClick={handleExecuteQuery}
              disabled={isLoading || !sqlQuery.trim()}
              title={`Run the statement (${SHORTCUT})`}
              className={`${CLS.BUTTON_PRIMARY} flex items-center gap-2`}
            >
              {isLoading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              Run Query
            </Button>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-hidden">
        <CodeMirror
          value={sqlQuery}
          onChange={(value) => dispatch(setSqlQuery(value))}
          extensions={extensions}
          theme={isDark ? oneDark : undefined}
          height="100%"
          placeholder={`Write SQL here. ${SHORTCUT} runs it.`}
          style={{
            height: '100%',
            overflow: 'auto'
          }}
          basicSetup={{
            lineNumbers: true,
            foldGutter: true,
            highlightActiveLine: true,
            searchKeymap: true,
            autocompletion: true,
            bracketMatching: true,
            dropCursor: false,
            indentOnInput: true,
          }}
        />
      </div>
    </div>
  )

  const resultsPanel = (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-1 border-b border-border bg-muted/30">
        <h3 className="text-sm font-semibold">Query Results</h3>
        {currentResult && currentResult.status === 'success' && (
          <div className="text-xs text-muted-foreground">
            <span>
              {currentResult.rows.length} rows • {Math.round(currentResult.runtime * 1000)}ms
            </span>
          </div>
        )}
      </div>
      
      <div className="flex-1 overflow-hidden">
        {isLoading && (
          <div className="flex items-center justify-center h-full text-muted-foreground">
            <div className="flex flex-col items-center gap-3">
              <Loader2 className="h-8 w-8 animate-spin" />
              <div className="text-center">
                <p className="text-sm">Running query...</p>
                <p className="text-xs text-muted-foreground/70 mt-1">
                  {formatElapsedTime(elapsedTime)}
                </p>
              </div>
            </div>
          </div>
        )}

        {!currentResult && !isLoading && (
          <div className="flex items-center justify-center h-full text-muted-foreground">
            <p>Run a query to see results</p>
          </div>
        )}

        {currentResult && currentResult.status === 'error' && (
          <div className="p-3 border border-destructive/20 rounded-lg bg-destructive/5 m-2">
            <h4 className="text-sm font-semibold text-destructive mb-2">Query Error</h4>
            <pre className="text-xs text-destructive/80 whitespace-pre-wrap">
              {currentResult.error}
            </pre>
          </div>
        )}

        {currentResult && currentResult.status === 'success' && currentResult.rows.length > 0 && (
          <BasicAGTable data={tableData} />
        )}

        {currentResult && currentResult.status === 'success' && currentResult.rows.length === 0 && (
          <div className="flex items-center justify-center h-full text-muted-foreground">
            <p>Query executed successfully but returned no results</p>
          </div>
        )}
      </div>
    </div>
  )

  return (
    <div className="h-full flex flex-col">
      <ResizablePanels
        direction="vertical"
        defaultSizes={[40, 60]}
        minSize={20}
        maxSize={80}
        className="h-full"
      >
        {sqlEditorPanel}
        {engine ? (
          <EngineOutput engine={engine} run={engineRun.run} error={engineRun.error} busy={engineRun.busy} />
        ) : (
          resultsPanel
        )}
      </ResizablePanels>
    </div>
  )
}
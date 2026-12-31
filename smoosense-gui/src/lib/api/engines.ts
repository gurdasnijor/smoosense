import { API_PREFIX } from '@/lib/utils/urlUtils'

/** An input of an action besides the SQL. */
export interface EngineField {
  name: string
  label: string
  type: 'text' | 'number' | 'table' | 'row'
  /** For a row: a DuckDB query, with {namespace} for the namespace the editor is in. */
  options: string | null
}

export interface EngineAction {
  name: string
  label: string
  description: string
  /** What the action takes from the editor: one SELECT, any statements, or nothing. */
  sql: 'select' | 'script' | null
  fields: EngineField[]
  /** The server rereads its tables after this action. */
  writes: boolean
}

/** A SQL engine the server offers besides DuckDB. */
export interface Engine {
  name: string
  label: string
  docs: string | null
  /** A first statement, with {table} for the open table's name. */
  starter: string | null
  actions: EngineAction[]
  examples: { label: string; sql: string }[]
  functions: boolean
}

export interface EngineFunction {
  name: string
  signature?: string
  description?: string
}

export type FieldValue = string | number | Record<string, unknown>

export interface EngineRun {
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'
  action: string
  start_ms: number
  end_ms?: number
  error?: string
  output?: Record<string, unknown>
}

export function hasEngines(): boolean {
  if (typeof window === 'undefined') return false
  return (window as Window & { ENGINES?: boolean }).ENGINES === true
}

export async function fetchEngines(): Promise<Engine[]> {
  const response = await fetch(`${API_PREFIX}/engines`)
  if (!response.ok) throw new Error('Failed to load the engines')
  return response.json()
}

export async function fetchEngineFunctions(engine: string): Promise<EngineFunction[]> {
  const response = await fetch(`${API_PREFIX}/engines/${encodeURIComponent(engine)}/functions`)
  if (!response.ok) throw new Error('Failed to load the functions')
  return response.json()
}

const runUrl = (engine: string, id: string) =>
  `${API_PREFIX}/engines/${encodeURIComponent(engine)}/runs/${id}`

/** Thrown when the server wants a signed-in user. */
export class SignInRequired extends Error {}

const DRAFT = 'smoosense.queryDraft'

/** What the editor held when its visitor left to sign in. */
export interface QueryDraft {
  tablePath: string | null
  namespace: string | null
  engine: string
  sql: string
}

/** Signing in leaves the page. Keep the editor's work for the return to this browser tab. */
export function keepDraft(draft: QueryDraft): void {
  sessionStorage.setItem(DRAFT, JSON.stringify(draft))
}

export function hasDraft(tablePath: string | null, namespace: string | null): boolean {
  const draft: QueryDraft | null = JSON.parse(sessionStorage.getItem(DRAFT) || 'null')
  return draft !== null && draft.tablePath === tablePath && draft.namespace === namespace
}

/** The kept work for this table or namespace, once. */
export function takeDraft(tablePath: string | null, namespace: string | null): QueryDraft | null {
  if (!hasDraft(tablePath, namespace)) return null
  const draft: QueryDraft = JSON.parse(sessionStorage.getItem(DRAFT) as string)
  sessionStorage.removeItem(DRAFT)
  return draft
}

async function failure(response: Response): Promise<Error> {
  if (response.status === 401) return new SignInRequired('Sign in to run this')
  const body = await response.json().catch(() => null)
  return new Error(body?.error || `The server answered ${response.status}`)
}

/** Start a run. Submitting the same run again is safe: only the first starts the work. */
export async function submitEngineRun(
  engine: string,
  id: string,
  body: {
    action: string
    table: string | null
    namespace: string | null
    sql?: string
    args: Record<string, FieldValue>
  },
): Promise<void> {
  const response = await fetch(runUrl(engine, id), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw await failure(response)
}

export async function fetchEngineRun(engine: string, id: string): Promise<EngineRun | null> {
  const response = await fetch(runUrl(engine, id))
  if (response.status === 404) return null
  if (!response.ok) throw await failure(response)
  return response.json()
}

/** Submit a run and wait for it to end. Its output on success, its error otherwise. */
export async function finishEngineRun(
  engine: string,
  id: string,
  body: Parameters<typeof submitEngineRun>[2],
): Promise<Record<string, unknown>> {
  await submitEngineRun(engine, id, body)
  for (;;) {
    const state = await fetchEngineRun(engine, id)
    // The server forgets runs when it restarts.
    if (!state) throw new Error('The server no longer has this run. Check its table before running it again.')
    if (state.status === 'FAILED') throw new Error(state.error || 'The run failed')
    if (state.status === 'SUCCEEDED') return state.output ?? {}
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}


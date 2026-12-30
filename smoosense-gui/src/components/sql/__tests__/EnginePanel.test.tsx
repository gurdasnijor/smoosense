import { act, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { EngineActions } from '../EnginePanel'
import { createTestStore } from '@/lib/test-utils'
import type { Engine, EngineAction } from '@/lib/api/engines'

const action = (name: string, sql: EngineAction['sql'], writes: boolean): EngineAction => ({
  name,
  label: name,
  description: '',
  sql,
  fields: [],
  writes,
})

const show = (engine: Engine, onRun: jest.Mock) => {
  const shortcut = { current: () => {} }
  render(
    <Provider store={createTestStore({ ui: { tablePath: null, namespace: 'demo' } })}>
      <EngineActions engine={engine} sql="SELECT 1" busy={false} shortcut={shortcut} onRun={onRun} />
    </Provider>,
  )
  return shortcut
}

describe('EngineActions', () => {
  const engine = (actions: EngineAction[]): Engine => ({
    name: 'daft',
    label: 'Daft',
    docs: null,
    starter: null,
    actions,
    examples: [],
    functions: false,
  })

  it('asks before the shortcut runs an action that writes, and the shortcut confirms', () => {
    const onRun = jest.fn()
    const run = action('Run', 'script', true)
    const shortcut = show(engine([action('Explain', 'select', false), run]), onRun)

    act(() => shortcut.current())
    expect(onRun).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', metaKey: true })

    expect(onRun).toHaveBeenCalledWith(run, {})
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('runs at once an action that asks nothing', () => {
    const onRun = jest.fn()
    const explain = action('Explain', 'select', false)
    const shortcut = show(engine([explain]), onRun)

    act(() => shortcut.current())

    expect(onRun).toHaveBeenCalledWith(explain, {})
  })
})

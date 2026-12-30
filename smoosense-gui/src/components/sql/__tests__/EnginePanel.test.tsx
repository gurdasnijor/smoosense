import { act, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { EngineActions } from '../EnginePanel'
import { createTestStore } from '@/lib/test-utils'
import type { Engine, EngineAction } from '@/lib/api/engines'

const action = (name: string, sql: EngineAction['sql'], fields: EngineAction['fields'] = []): EngineAction => ({
  name,
  label: name,
  description: '',
  sql,
  fields,
  writes: true,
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

  it('runs at once an action with no inputs, even one that writes', () => {
    const onRun = jest.fn()
    const run = action('Run', 'script')
    const shortcut = show(engine([action('Explain', 'select'), run]), onRun)

    act(() => shortcut.current())

    expect(onRun).toHaveBeenCalledWith(run, {})
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks for an action\'s inputs, and the shortcut submits them', () => {
    const onRun = jest.fn()
    const save = action('Save', 'select', [{ name: 'note', label: 'Note', type: 'text', options: null }])
    const shortcut = show(engine([save]), onRun)

    act(() => shortcut.current())
    expect(onRun).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'kept' } })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', metaKey: true })

    expect(onRun).toHaveBeenCalledWith(save, { note: 'kept' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

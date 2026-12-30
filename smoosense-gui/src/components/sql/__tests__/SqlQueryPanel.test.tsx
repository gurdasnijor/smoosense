import { render, act, screen, fireEvent, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { ReactElement } from 'react'
import SqlQueryPanel from '../SqlQueryPanel'
import { createTestStore } from '@/lib/test-utils'


const renderWithProvider = (component: ReactElement) => {
  const store = createTestStore({ ui: { tablePath: '/test/file.csv' } })
  return act(() => {
    return render(
      <Provider store={store}>
        {component}
      </Provider>
    )
  })
}

// Mock fetch
global.fetch = jest.fn()

describe('SqlQueryPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('should render without error', () => {
    expect(() => renderWithProvider(<SqlQueryPanel />)).not.toThrow()
  })

  it('offers an engine\'s examples before that engine is chosen', async () => {
    const example = { label: 'Find videos', sql: 'SELECT id FROM videos' }
    const daft = { name: 'daft', label: 'Daft', docs: null, starter: null, actions: [], examples: [example], functions: false }
    const page = window as Window & { ENGINES?: boolean }
    page.ENGINES = true
    ;(global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => [daft] })
    const store = createTestStore({ ui: { tablePath: null, namespace: 'demo' } })
    render(
      <Provider store={store}>
        <SqlQueryPanel />
      </Provider>
    )

    const examples = await screen.findByLabelText('Load an example')
    expect((screen.getByLabelText('SQL engine') as HTMLSelectElement).value).toBe('')
    fireEvent.change(examples, { target: { value: '0:0' } })

    await waitFor(() => expect((screen.getByLabelText('SQL engine') as HTMLSelectElement).value).toBe('daft'))
    expect(store.getState().ui.sqlQuery).toBe(example.sql)
    delete page.ENGINES
  })
})

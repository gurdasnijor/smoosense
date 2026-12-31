import { act, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import TabPage from '../page'
import { createTestStore } from '@/lib/test-utils'
import { loadTab, type TabViewer } from '@/lib/api/tabs'

const mockParams = jest.fn()
jest.mock('next/navigation', () => ({
  usePathname: () => '/Tab',
  useSearchParams: () => mockParams(),
}))
jest.mock('@/lib/api/tabs', () => ({ ...jest.requireActual('@/lib/api/tabs'), loadTab: jest.fn() }))

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })

describe('Tab page', () => {
  let viewer: TabViewer

  beforeEach(() => {
    jest.clearAllMocks()
    ;(loadTab as jest.Mock).mockResolvedValue({
      default: (props: { viewer: TabViewer }) => {
        viewer = props.viewer
        return <p>the studio</p>
      },
    })
    global.fetch = jest.fn(async (url: string, request?: RequestInit) => {
      if (url.endsWith('/tabs')) return json([{ name: 'studio', label: 'Studio', tables: ['clips'] }])
      if (url.endsWith('/catalog')) return json({ demo: ['clips'], empty: [] })
      if (url.endsWith('/query')) return json({ status: 'success', column_names: ['id', 'seconds'], rows: [['a', 2]] })
      if (url.includes('/runs/') && request?.method === 'POST') return json({}, 401)
      throw new Error(`unexpected ${url}`)
    }) as unknown as typeof fetch
  })

  const open = (search: string) => {
    mockParams.mockReturnValue(new URLSearchParams(search))
    return render(
      <Provider store={createTestStore()}>
        <TabPage />
      </Provider>,
    )
  }

  it('renders the host component and hands it the namespace and a way to read it', async () => {
    open('name=studio&namespace=demo')

    expect(await screen.findByText('the studio')).toBeTruthy()
    expect(loadTab).toHaveBeenCalledWith('studio')
    expect(viewer.namespace).toBe('demo')
    expect(await viewer.query('SELECT id, seconds FROM clips')).toEqual([{ id: 'a', seconds: 2 }])
    expect((global.fetch as jest.Mock).mock.calls.at(-1)[1].body).toContain('"namespace":"demo"')
  })

  it('offers sign-in when a run needs it, with the way back to the page as it is', async () => {
    open('name=studio&namespace=demo')
    await screen.findByText('the studio')

    let failure: Error | undefined
    await act(async () => {
      failure = await viewer
        .run('daft', '6f1c2b9a-8e4d-4f30-92ab-45cd00000000', { action: 'run', sql: 'SELECT 1' })
        .catch((error) => error)
    })

    expect(failure?.name).toBe('SignInRequired')
    expect(screen.getByRole('alert').textContent).toContain('Sign in to run this.')
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy()
  })

  it('loads nothing on a namespace that lacks the tables the tab reads', async () => {
    open('name=studio&namespace=empty')

    await waitFor(() => expect(screen.getByText(/empty has no clips/)).toBeTruthy())
    expect(loadTab).not.toHaveBeenCalled()
  })

  it('says so when the viewer has no such tab', async () => {
    open('name=other&namespace=demo')

    expect((await screen.findByRole('alert')).textContent).toBe('This viewer has no tab named other.')
    expect(loadTab).not.toHaveBeenCalled()
  })
})

import { fireEvent, render, screen, within } from '@testing-library/react'
import CatalogBrowser from '../CatalogBrowser'

const table = (name: string, rows: number, version: number, updated: number, media = false) => ({
  name,
  cnt_rows: rows,
  cnt_columns: 3,
  version,
  updated,
  media,
})
const names: Record<string, string[]> = { archive: ['clips'], demo: ['images', 'notes'] }
const listed: Record<string, unknown[]> = {
  archive: [table('clips', 4, 2, 1_700_000_000)],
  demo: [table('images', 12, 7, 1_800_000_000, true), table('notes', 1500, 1, 1_750_000_000)],
}

beforeEach(() => {
  global.fetch = jest.fn(async (url: string) => {
    const namespace = new URL(url, 'http://viewer.test').searchParams.get('dbPath')
    return { ok: true, json: async () => (namespace ? listed[namespace] : names) }
  }) as unknown as typeof fetch
  window.history.replaceState(null, '', '/')
})

const namespaces = () =>
  within(screen.getByLabelText('Namespaces'))
    .getAllByRole('button')
    .filter((button) => button.hasAttribute('aria-current'))
const tables = () => [...screen.getByLabelText('Tables').querySelectorAll('[data-table]')]

describe('CatalogBrowser', () => {
  it('opens the namespace changed most recently and lists its tables with their details', async () => {
    render(<CatalogBrowser />)

    const images = await screen.findByText('images')
    expect(namespaces().map((row) => row.querySelector('strong')?.textContent)).toEqual(['demo', 'archive'])
    expect(namespaces()[0].getAttribute('aria-current')).toBe('true')
    const row = images.closest('[data-table]') as HTMLElement
    expect(row.textContent).toContain('12')
    expect(row.textContent).toContain('v7')
    expect(within(row).getByLabelText('Open images gallery')).toBeTruthy()
    expect(tables().map((found) => found.getAttribute('data-table'))).toEqual(['images', 'notes'])
  })

  it('sorts the tables by a column and narrows both lists by a table\'s name', async () => {
    render(<CatalogBrowser />)
    await screen.findByText('images')

    fireEvent.click(within(screen.getByLabelText('Tables')).getByRole('button', { name: /Rows/ }))
    expect(tables().map((found) => found.getAttribute('data-table'))).toEqual(['notes', 'images'])

    fireEvent.change(screen.getByLabelText('Search namespaces and tables'), { target: { value: 'clips' } })
    expect(namespaces().map((row) => row.querySelector('strong')?.textContent)).toEqual(['archive'])
    expect(tables().map((found) => found.getAttribute('data-table'))).toEqual(['clips'])
  })

  it('opens on the namespace of the table that is open and marks that table', async () => {
    render(<CatalogBrowser current="archive/clips.lance" />)

    const clips = await screen.findByText('clips')
    expect(clips.closest('a')?.getAttribute('aria-current')).toBe('page')
    expect(window.location.search).toBe('')
  })

  it('hands over the chosen namespace when a page picks one, and leaves the address alone', async () => {
    const use = jest.fn()
    render(<CatalogBrowser onUse={use} />)
    await screen.findByText('images')

    fireEvent.click(namespaces()[1])
    expect(tables().map((found) => found.getAttribute('data-table'))).toEqual(['clips'])
    expect(screen.queryByText('Write SQL')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Use this namespace' }))

    expect(use).toHaveBeenCalledWith('archive')
    expect(window.location.search).toBe('')
  })

  it('offers a tab of the host application on the namespaces that have its tables', async () => {
    const page = window as Window & { TABS?: boolean }
    page.TABS = true
    const catalog = global.fetch
    global.fetch = jest.fn(async (url: string) =>
      url.endsWith('/tabs')
        ? { ok: true, json: async () => [{ name: 'studio', label: 'Studio', tables: ['images', 'notes'] }] }
        : catalog(url),
    ) as unknown as typeof fetch
    try {
      render(<CatalogBrowser />)

      const link = await screen.findByText('Studio')
      expect(link.getAttribute('href')).toBe('./Tab?name=studio&namespace=demo')
      fireEvent.click(namespaces()[1])
      expect(screen.queryByText('Studio')).toBeNull()
    } finally {
      delete page.TABS
    }
  })
})

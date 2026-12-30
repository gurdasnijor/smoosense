import { fireEvent, render, screen } from '@testing-library/react'
import CatalogBrowser from '../CatalogBrowser'

// The letters of "clips" are scattered through the first dataset's names.
const catalog = { catalog_lists: ['images', 'prompts'], other: ['clips'] }

beforeAll(() => {
  // cmdk measures and scrolls its list, which jsdom does not implement.
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = jest.fn()
})

beforeEach(() => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => catalog })
})

describe('CatalogBrowser', () => {
  it('shows one row for each dataset and finds a dataset by a table it holds', async () => {
    render(<CatalogBrowser />)

    expect(await screen.findAllByRole('option')).toHaveLength(2)
    fireEvent.change(screen.getByPlaceholderText('Find a dataset or a table...'), { target: { value: 'clips' } })

    const found = screen.getAllByRole('option')
    expect(found).toHaveLength(1)
    expect(found[0].textContent).toContain('other')
  })

  it('lists the open table\'s dataset first, to move between its tables', async () => {
    render(<CatalogBrowser current="catalog_lists/prompts.lance" />)

    const rows = await screen.findAllByRole('option')
    expect(rows.map((row) => row.getAttribute('data-value'))).toEqual([
      'catalog_lists/images',
      'catalog_lists/prompts',
      'catalog_lists',
      'other',
    ])
  })
})

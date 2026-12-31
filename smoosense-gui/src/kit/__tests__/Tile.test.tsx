import { fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { createTestStore } from '@/lib/test-utils'
import { provideKit } from '..'
import type * as Kit from '../../../public/kit/index'

describe('Tile', () => {
  let Tile: typeof Kit.Tile
  beforeAll(() => {
    provideKit()
    Tile = (globalThis as unknown as { SmooSenseKit: { kit: typeof Kit } }).SmooSenseKit.kit.Tile
  })
  const show = (props: Kit.TileProps) => render(<Provider store={createTestStore()}><Tile {...props} /></Provider>)

  it('is a button that says whether it is picked', () => {
    const onPick = jest.fn()
    show({ src: '/media/a.jpg', alt: 'a', caption: '0:30', picked: true, onPick })

    const tile = screen.getByRole('button', { pressed: true })
    expect(tile.textContent).toBe('0:30')
    expect(screen.getByAltText('a').getAttribute('loading')).toBe('lazy')
    fireEvent.click(tile)
    expect(onPick).toHaveBeenCalled()
  })

  it('is only a picture when there is nothing to pick', () => {
    show({ src: '/media/a.jpg', alt: 'a' })

    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByAltText('a')).toBeTruthy()
  })
})

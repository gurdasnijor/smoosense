import { configureStore } from '@reduxjs/toolkit'
import { createAsyncDataSlice } from '../createAsyncDataSlice'

describe('createAsyncDataSlice', () => {
  it('keeps the answer to the newest fetch when an older one arrives after it', async () => {
    const waiting: Record<string, (rows: string) => void> = {}
    const { reducer, fetchThunk, actions } = createAsyncDataSlice<string, string>({
      name: 'rows',
      fetchFunction: (query) => new Promise((resolve) => (waiting[query] = resolve)),
    })
    const store = configureStore({ reducer: { rows: reducer } })

    const slow = store.dispatch(fetchThunk('page 2'))
    store.dispatch(actions.setNeedRefresh(true))
    const fast = store.dispatch(fetchThunk('filtered'))
    waiting['filtered']('one row')
    await fast
    waiting['page 2']('ten rows')
    await slow

    expect(store.getState().rows.data).toBe('one row')
    expect(store.getState().rows.loading).toBe(false)
  })
})

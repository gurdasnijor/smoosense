import viewing, { setPageNumber } from '../viewingSlice'
import { setColumnFilter } from '@/lib/features/colDefs/agSlice'

describe('viewingSlice', () => {
  it('goes back to the first page when a filter changes', () => {
    const onThird = viewing(undefined, setPageNumber(3))
    expect(onThird.pageNumber).toBe(3)

    const filtered = viewing(onThird, setColumnFilter({ columnName: 'id', filter: undefined }))
    expect(filtered.pageNumber).toBe(1)
  })
})

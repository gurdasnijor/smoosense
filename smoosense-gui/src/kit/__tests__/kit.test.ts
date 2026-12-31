import * as react from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { readFileSync } from 'fs'
import { join } from 'path'
import { provideKit } from '..'
import { TAB_IMPORTS } from '../imports'

const served = join(__dirname, '../../../public')

describe('what a tab imports', () => {
  beforeAll(provideKit)

  it('is this page’s React, whole', async () => {
    const shim = await import('../../../public/kit/react.js')

    expect(Object.keys(shim).filter((name) => name !== 'default').sort()).toEqual(
      Object.keys(react).filter((name) => name !== 'default').sort(),
    )
    expect(shim.useState).toBe(react.useState)
    expect(shim.default.createElement).toBe(react.createElement)
  })

  it('is this page’s JSX runtime', async () => {
    const shim = await import('../../../public/kit/jsx-runtime.js')

    expect(shim.jsx).toBe(jsxRuntime.jsx)
    expect(Object.keys(shim).sort()).toEqual(['Fragment', 'jsx', 'jsxs'])
  })

  it('is every component the kit declares', async () => {
    const shim = await import('../../../public/kit/index.js')
    const declared = [...readFileSync(join(served, 'kit/index.d.ts'), 'utf8').matchAll(/^export declare const (\w+)/gm)]

    expect(Object.keys(shim).sort()).toEqual(declared.map((match) => match[1]).sort())
    for (const component of Object.values(shim)) expect(component).toBeTruthy()
  })

  it('is mapped to files the viewer serves', () => {
    for (const address of Object.values(TAB_IMPORTS.imports)) {
      expect(() => readFileSync(join(served, address))).not.toThrow()
    }
  })
})

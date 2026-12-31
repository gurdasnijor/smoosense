'use client'

import * as react from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import type * as Kit from '../../public/kit/index'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import ImageBlock from '@/components/common/ImageBlock'
import { cn } from '@/lib/utils'

/** A picture framed as GalleryItem frames one, at the width it is given. */
function Tile({ src, alt, caption, picked = false, onPick, className }: Kit.TileProps) {
  const frame = cn(
    'gallery-item block w-full overflow-hidden rounded-lg border text-left transition-all',
    onPick && 'cursor-pointer',
    onPick && !picked && 'hover:shadow-md hover:ring-1 hover:ring-primary',
    picked && 'bg-attention/10 ring-2 ring-attention',
    className,
  )
  const content = (
    <>
      <ImageBlock src={src} alt={alt} loading="lazy" className="aspect-square w-full" />
      {caption != null && <div className="truncate border-t bg-background px-2 py-1 text-xs">{caption}</div>}
    </>
  )
  return onPick ? (
    <button type="button" aria-pressed={picked} className={frame} onClick={onPick}>
      {content}
    </button>
  ) : (
    <div className={frame}>{content}</div>
  )
}

// What public/kit/index.d.ts declares, and nothing else.
const kit = { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Slider, Tile } satisfies typeof Kit

/** Put this page's React and the kit where the modules under public/kit read them. */
export function provideKit() {
  Object.assign(globalThis, { SmooSenseKit: { react, jsxRuntime, kit } })
}

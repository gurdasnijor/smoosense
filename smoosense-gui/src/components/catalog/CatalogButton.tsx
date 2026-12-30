'use client'

import { ReactNode, useState } from 'react'
import { ChevronDown, Database } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import CatalogBrowser from './CatalogBrowser'

/**
 * Where the page is in the catalog, as a button beside the logo. It opens the catalog over the page:
 * to open another table, or with `onUse` to hand a namespace back to a page that stays open.
 */
export default function CatalogButton({
  title,
  children,
  current,
  onUse,
}: {
  title: string
  children: ReactNode
  current?: string
  onUse?: (namespace: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        title={title}
        className="flex h-8 min-w-0 items-center gap-2 rounded-md border border-input px-3 text-sm hover:bg-accent"
        onClick={() => setOpen(true)}
      >
        <Database className="h-4 w-4 shrink-0 text-muted-foreground" />
        {children}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="flex max-w-none flex-col gap-3 p-4"
          style={{ width: '90vw', height: '85vh' }}
          aria-describedby={undefined}
        >
          <DialogTitle className="text-base">{title}</DialogTitle>
          <div className="min-h-0 flex-1">
            <CatalogBrowser
              current={current}
              onUse={
                onUse &&
                ((namespace) => {
                  setOpen(false)
                  onUse(namespace)
                })
              }
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

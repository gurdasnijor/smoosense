/**
 * What the viewer gives a tab of the host application's.
 *
 * A tab is an ES module whose default export is a React component taking `TabProps`. The viewer
 * renders it under its own navigation, inside its theme, and its pages map three imports for the
 * module: `react` and `react/jsx-runtime` to the React the viewer runs, and `smoosense/kit` to
 * the components declared here. A tab's bundler leaves those three as imports.
 *
 * This file ships with the viewer, at `kit/index.d.ts` of its static files, so a tab is checked
 * against the viewer that serves it. The components look as they do in the viewer. A class a tab
 * passes is the tab's own: the viewer's stylesheet holds only the classes of its own source.
 */
import type { ButtonHTMLAttributes, FunctionComponent, ReactNode } from 'react'

export interface TabViewer {
  /** The namespace the tab is open on. */
  namespace: string
  /** The rows of one DuckDB SELECT over the namespace's tables, keyed by column. */
  query: (sql: string) => Promise<Record<string, unknown>[]>
  /**
   * Run an action of an engine and wait for its output. The caller names the run, and
   * submitting a name again follows that run instead of starting another, so a tab that
   * keeps the name can pick its run up after a reload. A visitor who is not signed in is
   * offered sign-in by the viewer, and the call fails with an error named SignInRequired.
   */
  run: (
    engine: string,
    id: string,
    call: { action: string; sql?: string; args?: Record<string, string | number | Record<string, unknown>> },
  ) => Promise<Record<string, unknown>>
}

export interface TabProps {
  viewer: TabViewer
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link'
  size?: 'default' | 'sm' | 'lg' | 'icon'
}
export declare const Button: FunctionComponent<ButtonProps>

export interface SliderProps {
  /** One handle for each value, in ascending order. */
  value: number[]
  /** Called as a handle moves. */
  onValueChange?: (value: number[]) => void
  /** Called when a handle is let go. */
  onValueCommit?: (value: number[]) => void
  min?: number
  max?: number
  step?: number
  /** The least distance between two handles, in steps. A handle stops short of it. */
  minStepsBetweenThumbs?: number
  disabled?: boolean
  className?: string
  'aria-label'?: string
}
export declare const Slider: FunctionComponent<SliderProps>

export interface SelectProps {
  value?: string
  onValueChange?: (value: string) => void
  disabled?: boolean
  /** A `SelectTrigger` and a `SelectContent`. */
  children?: ReactNode
}
export declare const Select: FunctionComponent<SelectProps>
/** The button that opens the list. It holds a `SelectValue`. */
export declare const SelectTrigger: FunctionComponent<{
  className?: string
  'aria-label'?: string
  children?: ReactNode
}>
export declare const SelectValue: FunctionComponent<{ placeholder?: ReactNode }>
export declare const SelectContent: FunctionComponent<{ children?: ReactNode }>
/** One choice. Its value is not the empty string. */
export declare const SelectItem: FunctionComponent<{ value: string; children?: ReactNode }>

export interface TileProps {
  /** The picture. A video served by a catalog has one at its address with `?poster=1`. */
  src: string
  alt: string
  caption?: ReactNode
  /** Drawn as the gallery draws a picked item. */
  picked?: boolean
  /** Makes the tile a button. */
  onPick?: () => void
  className?: string
}
/** A picture as the gallery frames one. It fills the width it is given and is square. */
export declare const Tile: FunctionComponent<TileProps>

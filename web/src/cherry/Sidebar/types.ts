// Repris de Cherry Studio (AGPL-3.0) : src/renderer/components/Sidebar/types.ts
import type { ReactNode } from 'react'

import type { CommandContextMenuExtraItem } from '@renderer/components/command'

export interface SidebarIconPresentation {
  slotSize: number
  glyphSize: number
  active?: boolean
}

/**
 * A fully-resolved, type-agnostic sidebar row. The app shell produces these through
 * the shortcut registry; the presentation layer has no resource-domain dependencies.
 */
export interface ResolvedSidebarEntry {
  /** Stable identity used as both React key and reorder key. */
  key: string
  label: string
  renderIcon: (presentation: SidebarIconPresentation) => ReactNode
  isActive: boolean
  statusLabel?: string
  /** EdgesLab : sous-titre, élément à droite et titre de section avant la ligne */
  description?: ReactNode
  suffix?: ReactNode
  sectionTitle?: string
  onOpen: () => void
  disabled?: boolean
  onOpenNewTab?: () => void
  contextMenuItems?: readonly CommandContextMenuExtraItem[]
}

export type SidebarLayout = 'hidden' | 'icon' | 'full'

export type SidebarVisibleLayout = Exclude<SidebarLayout, 'hidden'>

export interface SidebarUser {
  name: string
  avatar?: string
  indicator?: ReactNode
  onClick?: () => void
}

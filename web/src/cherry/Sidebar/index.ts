// Repris de Cherry Studio (AGPL-3.0) : src/renderer/components/Sidebar/index.ts
export {
  getSidebarDisplayWidth,
  getSidebarLayout,
  isIntermediateSidebarWidth,
  normalizeSidebarWidth,
  SIDEBAR_FULL_THRESHOLD,
  SIDEBAR_HIDDEN_THRESHOLD,
  SIDEBAR_ICON_WIDTH,
  SIDEBAR_MAX_WIDTH
} from './constants'
export { UserAvatar } from './primitives'
export { Sidebar, type SidebarProps } from './Sidebar'
export type {
  ResolvedSidebarEntry,
  SidebarIconPresentation,
  SidebarLayout,
  SidebarUser,
  SidebarVisibleLayout
} from './types'

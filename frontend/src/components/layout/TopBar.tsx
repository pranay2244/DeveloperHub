import { Menu, RefreshCw } from 'lucide-react'
import type { ServiceId, ServiceState } from '../../types/domain'
import { LiveConnectionStatus, SegmentedControl } from '../ui/UiPrimitives'

export function TopBar({
  activeService,
  onSelectService,
  gameCutState,
  codeAcademyState,
  isRefreshing,
  onRefresh,
  onOpenMobileMenu,
  onGoHome,
}: {
  activeService: ServiceId
  onSelectService: (service: ServiceId) => void
  gameCutState: ServiceState
  codeAcademyState: ServiceState
  isRefreshing: boolean
  onRefresh: () => void
  onOpenMobileMenu: () => void
  onGoHome: () => void
}) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="icon-btn mobile-menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <Menu size={17} />
        </button>
        <button type="button" className="brand-btn" onClick={onGoHome}>
          Developer<span>Hub</span>
        </button>
      </div>

      <nav className="topbar-services" aria-label="Active service selector">
        <SegmentedControl<ServiceId>
          ariaLabel="Select active service"
          value={activeService}
          onChange={onSelectService}
          options={[
            { value: 'gamecut', label: 'GameCut' },
            { value: 'codeacademy', label: 'CodeAcademy' },
          ]}
        />
      </nav>

      <div className="topbar-right">
        <div className="topbar-health" aria-label="Service health">
          <LiveConnectionStatus label="GameCut" state={gameCutState} />
          <span className="meta-sep" aria-hidden="true">/</span>
          <LiveConnectionStatus label="CodeAcademy" state={codeAcademyState} />
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onRefresh}
          aria-label="Refresh workspace data"
          title="Refresh workspace data"
        >
          <RefreshCw size={15} className={isRefreshing ? 'spin' : undefined} />
        </button>
        <div className="avatar" title="Workspace owner">P</div>
      </div>
    </header>
  )
}

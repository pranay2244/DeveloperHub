import {
  BarChart3,
  BookOpen,
  Calendar,
  Clapperboard,
  Eye,
  Film,
  FolderKanban,
  Gamepad2,
  GitBranch,
  History,
  LayoutDashboard,
  ListChecks,
  PlayCircle,
  Sparkles,
  X,
} from 'lucide-react'
import type {
  CodeAcademyView,
  GameCutView,
  GlobalPage,
  RouteState,
  ServiceId,
} from '../../types/domain'

const GLOBAL_ITEMS: Array<{ page: GlobalPage; label: string; icon: typeof LayoutDashboard }> = [
  { page: 'overview', label: 'Overview', icon: LayoutDashboard },
  { page: 'pipeline', label: 'Pipeline', icon: GitBranch },
  { page: 'analytics', label: 'Analytics', icon: BarChart3 },
  { page: 'calendar', label: 'Calendar', icon: Calendar },
]

const GAMECUT_ITEMS: Array<{ view: GameCutView; label: string; icon: typeof Film }> = [
  { view: 'dashboard', label: 'Dashboard', icon: Clapperboard },
  { view: 'games', label: 'Games', icon: Gamepad2 },
  { view: 'recordings', label: 'Recordings', icon: Film },
  { view: 'vision-review', label: 'Vision Review', icon: Eye },
  { view: 'review-history', label: 'Review History', icon: History },
  { view: 'projects', label: 'Projects', icon: FolderKanban },
  { view: 'renders', label: 'Renders & Exports', icon: Sparkles },
]

const CODEACADEMY_ITEMS: Array<{ view: CodeAcademyView; label: string; icon: typeof BookOpen }> = [
  { view: 'dashboard', label: 'Dashboard', icon: BookOpen },
  { view: 'topics', label: 'Topics', icon: ListChecks },
  { view: 'content', label: 'Content', icon: Film },
  { view: 'runs', label: 'Production Runs', icon: PlayCircle },
]

export function Sidebar({
  activeService,
  route,
  onNavigate,
  mobileOpen,
  onCloseMobile,
}: {
  activeService: ServiceId
  route: RouteState
  onNavigate: (next: RouteState) => void
  mobileOpen: boolean
  onCloseMobile: () => void
}) {
  const select = (next: RouteState) => {
    onNavigate(next)
    onCloseMobile()
  }

  return (
    <>
      {mobileOpen ? (
        <div className="sidebar-backdrop" onClick={onCloseMobile} aria-hidden="true" />
      ) : null}
      <aside className={`sidebar${mobileOpen ? ' open' : ''}`} aria-label="Workspace navigation">
        <div className="sidebar-mobile-head">
          <span className="sidebar-mobile-title">Navigation</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
          >
            <X size={16} />
          </button>
        </div>

        <div className="sidebar-group">
          <div className="sidebar-heading">Global workspace</div>
          <nav className="sidebar-nav">
            {GLOBAL_ITEMS.map(({ page, label, icon: Icon }) => {
              const active = route.section === 'global' && route.page === page
              return (
                <button
                  key={page}
                  type="button"
                  className={`nav-link${active ? ' active' : ''}`}
                  onClick={() => select({ section: 'global', page })}
                >
                  <Icon size={15} />
                  <span>{label}</span>
                </button>
              )
            })}
          </nav>
        </div>

        <div className="sidebar-divider" />

        <div className="sidebar-group">
          <div className="sidebar-heading">
            {activeService === 'gamecut' ? 'GameCut' : 'CodeAcademy'}
          </div>
          <nav className="sidebar-nav">
            {activeService === 'gamecut'
              ? GAMECUT_ITEMS.map(({ view, label, icon: Icon }) => {
                  const active =
                    route.section === 'service' &&
                    route.service === 'gamecut' &&
                    route.view === view
                  return (
                    <button
                      key={view}
                      type="button"
                      className={`nav-link service-gamecut${active ? ' active' : ''}`}
                      onClick={() => select({ section: 'service', service: 'gamecut', view })}
                    >
                      <Icon size={15} />
                      <span>{label}</span>
                    </button>
                  )
                })
              : CODEACADEMY_ITEMS.map(({ view, label, icon: Icon }) => {
                  const active =
                    route.section === 'service' &&
                    route.service === 'codeacademy' &&
                    route.view === view
                  return (
                    <button
                      key={view}
                      type="button"
                      className={`nav-link service-codeacademy${active ? ' active' : ''}`}
                      onClick={() => select({ section: 'service', service: 'codeacademy', view })}
                    >
                      <Icon size={15} />
                      <span>{label}</span>
                    </button>
                  )
                })}
          </nav>
        </div>
      </aside>
    </>
  )
}

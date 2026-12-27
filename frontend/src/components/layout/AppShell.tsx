import type { ReactNode } from 'react'

export function AppShell({
  topBar,
  sidebar,
  children,
}: {
  topBar: ReactNode
  sidebar: ReactNode
  children: ReactNode
}) {
  return (
    <div className="app-shell">
      {topBar}
      <div className="app-body">
        {sidebar}
        <main className="main-content">{children}</main>
      </div>
    </div>
  )
}

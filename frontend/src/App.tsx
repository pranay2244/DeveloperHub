import { useEffect, useState } from 'react'
import { Activity, BookOpen, Clapperboard, Code2, FolderKanban, Home, RefreshCw } from 'lucide-react'

type Module = 'Overview' | 'GameCut' | 'CodeAcademy'
type ServiceState = 'checking' | 'online' | 'offline'
type Topic = { id: number | string; title: string; description?: string; status?: string }

const api = async (path: string) => {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  return response.json()
}

function App() {
  const [active, setActive] = useState<Module>('Overview')
  const [gamecut, setGamecut] = useState<ServiceState>('checking')
  const [academy, setAcademy] = useState<ServiceState>('checking')
  const [recordings, setRecordings] = useState<any[]>([])
  const [projects, setProjects] = useState<any[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [content, setContent] = useState<any[]>([])
  const [error, setError] = useState('')

  const refresh = async () => {
    setError('')
    const checks = await Promise.allSettled([
      api('/api/gamecut/health'),
      api('/api/codeacademy/health'),
      api('/api/gamecut/recordings'),
      api('/api/gamecut/projects'),
      api('/api/codeacademy/topics'),
      api('/api/codeacademy/content?limit=100'),
    ])
    setGamecut(checks[0].status === 'fulfilled' ? 'online' : 'offline')
    setAcademy(checks[1].status === 'fulfilled' ? 'online' : 'offline')
    if (checks[2].status === 'fulfilled') setRecordings(Array.isArray(checks[2].value) ? checks[2].value : checks[2].value.items ?? [])
    if (checks[3].status === 'fulfilled') setProjects(Array.isArray(checks[3].value) ? checks[3].value : checks[3].value.items ?? [])
    if (checks[4].status === 'fulfilled') setTopics(Array.isArray(checks[4].value) ? checks[4].value : checks[4].value.items ?? [])
    if (checks[5].status === 'fulfilled') setContent(Array.isArray(checks[5].value) ? checks[5].value : checks[5].value.items ?? [])
  }

  useEffect(() => { void refresh() }, [])

  const nav = [
    { name: 'Overview' as const, icon: Home },
    { name: 'GameCut' as const, icon: Clapperboard },
    { name: 'CodeAcademy' as const, icon: BookOpen },
  ]
  const status = (value: ServiceState) => <span className={`state-dot ${value}`} />

  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand" onClick={() => setActive('Overview')}><span className="brand-mark"><i/><i/><i/></span><span className="brand-name">Developer<span>Hub</span></span></button>
      <div className="sidebar-label">WORKSPACE</div>
      <nav className="primary-nav">{nav.map(item => { const Icon = item.icon; return <button key={item.name} className={`nav-item ${active === item.name ? 'active' : ''}`} onClick={() => setActive(item.name)}><Icon size={17}/>{item.name}<span className="nav-indicator"/></button> })}</nav>
      <div className="sidebar-bottom"><div className="node-card"><div className="node-topline"><span className="node-dot"/> LOCAL ENVIRONMENT</div><strong>Mac Mini</strong><span className="node-caption">Development workspace</span></div><div className="sidebar-footer"><span className="footer-pulse"/> All modules in one place</div></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="breadcrumbs">Workspace <span className="crumb-slash">/</span> <strong>{active}</strong></div><div className="topbar-right"><button className="refresh-button" onClick={() => void refresh()} title="Refresh services"><RefreshCw size={15}/></button><div className="network-status"><span className="network-dot"/> LOCAL</div><div className="avatar">P</div></div></header>
      <div className="page-content">
        {active === 'Overview' && <>
          <section className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> YOUR DEVELOPMENT WORKSPACE</div><h1>Build. Create.<br/><span>Ship better.</span></h1><p className="welcome-copy">One workspace for your creative and development projects. Choose a module to continue where you left off.</p></div><div className="welcome-orbit"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit-core"><Code2 size={30}/></div><i className="orbit-node node-a"/><i className="orbit-node node-b"/><i className="orbit-node node-c"/></div></section>
          <section className="section-block"><div className="section-heading"><div><div className="eyebrow">PROJECTS</div><h2>Your workspaces</h2></div><span className="section-meta">2 MODULES</span></div><div className="project-grid">
            <ProjectCard title="GameCut" description="Your gaming video production workspace. Manage recordings, projects and video review." icon={<Clapperboard size={20}/>} state={gamecut} features={['Recordings','Projects','Vision Review']} onOpen={() => setActive('GameCut')}/>
            <ProjectCard title="CodeAcademy" description="Create and manage educational content, topics and production workflows." icon={<BookOpen size={20}/>} state={academy} features={['Topics','Content','Production']} onOpen={() => setActive('CodeAcademy')}/>
          </div></section>
          <section className="system-section"><div className="section-heading"><div><div className="eyebrow">ENVIRONMENT</div><h2>Service status</h2></div></div><div className="system-panel"><SystemRow icon={<Home size={15}/>} title="DeveloperHub" detail="React + Vite frontend" port="5173" state="online"/><SystemRow icon={<Clapperboard size={15}/>} title="GameCut API" detail="Media and project services" port="8001" state={gamecut}/><SystemRow icon={<BookOpen size={15}/>} title="CodeAcademy API" detail="Studio content services" port="8000" state={academy}/><SystemRow icon={<Activity size={15}/>} title="Vision Review API" detail="Candidate review and annotations" port="8765" state="checking"/></div><p className="status-note">Service status is checked when the workspace loads or when you refresh.</p></section>
        </>}
        {active === 'GameCut' && <><button className="back-link" onClick={() => setActive('Overview')}>← Back to workspace</button><ModuleHero title="GameCut" subtitle="Gaming video production workspace" description="Manage your recordings and projects, then review candidate moments for your edits." monogram="GC"/><div className="module-tabs"><span className="module-tab active">Recordings ({recordings.length})</span><span className="module-tab">Projects ({projects.length})</span><a className="module-tab" href="/api/vision-review/api/state" target="_blank" rel="noreferrer">Vision Review API ↗</a></div><DataPanel title="Recent recordings" items={recordings} empty="No recordings returned by the GameCut API."/><DataPanel title="Projects" items={projects} empty="No projects returned by the GameCut API."/></>}
        {active === 'CodeAcademy' && <><button className="back-link" onClick={() => setActive('Overview')}>← Back to workspace</button><ModuleHero title="CodeAcademy" subtitle="Educational content studio" description="Organise learning topics, manage content pieces and plan your production workflow." monogram="CA"/><div className="stats-grid"><Stat label="Topics" value={topics.length}/><Stat label="Content pieces" value={content.length}/><Stat label="API status" value={academy}/></div><DataPanel title="Topics" items={topics} empty="No topics returned by the CodeAcademy API."/><DataPanel title="Content" items={content} empty="No content returned by the CodeAcademy API."/></>}
        {error && <p className="topics-error">{error}</p>}
      </div>
    </main>
  </div>
}

function ProjectCard({title,description,icon,state,features,onOpen}:{title:string;description:string;icon:React.ReactNode;state:ServiceState;features:string[];onOpen:()=>void}) {
  return <article className={`project-card ${title === 'CodeAcademy' ? 'academy-card' : ''}`}><div className="card-top"><div className={`project-symbol ${title === 'CodeAcademy' ? 'academy-symbol' : 'gamecut-symbol'}`}>{icon}</div><span className="project-tag">WORKSPACE / 0{title === 'GameCut' ? 1 : 2}</span></div><div className="project-copy"><h3>{title}</h3><p>{description}</p></div><div className="feature-list">{features.map(f=><span key={f}>{f}</span>)}</div><div className="card-bottom"><span className="service-state">{state === 'online' ? 'API ONLINE' : state === 'offline' ? 'API OFFLINE' : 'CHECKING API'}</span><button className="open-button" onClick={onOpen}>Open workspace <span>↗</span></button></div></article>
}
function ModuleHero({title,subtitle,description,monogram}:{title:string;subtitle:string;description:string;monogram:string}) { return <section className={`module-hero ${title === 'CodeAcademy' ? 'codeacademy-hero' : ''}`}><div className="module-monogram">{monogram}</div><div><div className="eyebrow">{subtitle.toUpperCase()}</div><h1>{title}</h1><p>{description}</p></div></section> }
function DataPanel({title,items,empty}:{title:string;items:any[];empty:string}) { return <section className="module-details"><div className="section-heading"><h2>{title}</h2><span className="section-meta">{items.length} ITEMS</span></div><div className="data-panel">{items.length ? items.slice(0,12).map((item,i)=><div className="data-row" key={item.id ?? i}><FolderKanban size={15}/><span>{item.title ?? item.name ?? item.filename ?? item.id ?? 'Untitled item'}</span><small>{item.status ?? item.content_type ?? ''}</small></div>) : <p className="empty-state">{empty}</p>}</div></section> }
function Stat({label,value}:{label:string;value:React.ReactNode}) { return <div className="stat-card"><span>{label}</span><strong>{value}</strong></div> }
function SystemRow({icon,title,detail,port,state}:{icon:React.ReactNode;title:string;detail:string;port:string;state:ServiceState}) { return <div className="system-item"><span className="system-icon">{icon}</span><div className="system-info"><strong>{title}</strong><span>{detail}</span></div><code className="system-port">:{port}</code><span className={`system-live ${state}`}>{state === 'online' ? 'ONLINE' : state === 'offline' ? 'OFFLINE' : 'UNKNOWN'}</span></div> }

export default App

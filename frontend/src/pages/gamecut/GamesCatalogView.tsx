import { useMemo, useState } from 'react'
import { Gamepad2, Pencil, Plus, RefreshCw, Search } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import { resolveGameImageUrl } from '../../services/gameCutAdapter'
import type { BackendGame } from '../../types/domain'
import { GameFormModal } from './GameFormModal'

function GameCoverThumb({ game }: { game: BackendGame }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const src = resolveGameImageUrl(game)
  const showImage = Boolean(src && failedSrc !== src)

  return (
    <div className="gc-game-cover">
      {showImage && src ? (
        <img
          src={src}
          alt={game.title}
          loading="lazy"
          className="gc-game-cover-img"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <div className="gc-game-cover-fallback" aria-hidden="true">
          <Gamepad2 size={28} />
        </div>
      )}
    </div>
  )
}

export function GamesCatalogView({
  games,
  loading,
  error,
  isMockMode,
  onRetry,
  onRefresh,
}: {
  games: BackendGame[]
  loading: boolean
  error: string
  isMockMode: boolean
  onRetry: () => Promise<void> | void
  onRefresh: () => Promise<void> | void
}) {
  const [search, setSearch] = useState('')
  const [platformFilter, setPlatformFilter] = useState('')
  const [genreFilter, setGenreFilter] = useState('')
  const [formState, setFormState] = useState<{ open: boolean; game: BackendGame | null }>({
    open: false,
    game: null,
  })

  const platformOptions = useMemo(() => {
    const unique = Array.from(
      new Set(games.map((g) => g.platform?.trim()).filter((v): v is string => Boolean(v))),
    ).sort((a, b) => a.localeCompare(b))
    return [{ value: '', label: 'All platforms' }, ...unique.map((p) => ({ value: p, label: p }))]
  }, [games])

  const genreOptions = useMemo(() => {
    const unique = Array.from(
      new Set(games.map((g) => g.genre?.trim()).filter((v): v is string => Boolean(v))),
    ).sort((a, b) => a.localeCompare(b))
    return [{ value: '', label: 'All genres' }, ...unique.map((g) => ({ value: g, label: g }))]
  }, [games])

  const existingSlugs = useMemo(() => new Set(games.map((g) => g.slug.toLowerCase())), [games])

  const filteredGames = useMemo(() => {
    const term = search.trim().toLowerCase()
    return games.filter((game) => {
      if (platformFilter && (game.platform?.trim() ?? '') !== platformFilter) return false
      if (genreFilter && (game.genre?.trim() ?? '') !== genreFilter) return false
      if (!term) return true
      const haystack = [
        game.title,
        game.slug,
        game.platform ?? '',
        game.genre ?? '',
        game.developer ?? '',
        ...(game.default_tags ?? []),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(term)
    })
  }, [games, search, platformFilter, genreFilter])

  const hasFilters = Boolean(search.trim() || platformFilter || genreFilter)

  return (
    <div className="page-stack">
      <PageHeader
        title="Games"
        meta={`GameCut catalogue · ${games.length} ${games.length === 1 ? 'game' : 'games'}${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={loading}
              onClick={() => void onRefresh()}
            >
              <RefreshCw size={14} className={loading ? 'spin' : undefined} /> Refresh
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setFormState({ open: true, game: null })}
            >
              <Plus size={14} /> Add Game
            </button>
          </>
        }
      />

      {error ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void onRetry()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {games.length > 0 ? (
        <div className="gc-games-toolbar">
          <div className="gc-games-search">
            <Search size={14} className="gc-games-search-icon" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search games"
              placeholder="Search title, slug, developer, or tags..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="gc-games-filters">
            {platformOptions.length > 1 ? (
              <CustomSelect
                id="gc-games-platform-filter"
                ariaLabel="Filter by platform"
                compact
                value={platformFilter}
                onChange={setPlatformFilter}
                options={platformOptions}
              />
            ) : null}
            {genreOptions.length > 1 ? (
              <CustomSelect
                id="gc-games-genre-filter"
                ariaLabel="Filter by genre"
                compact
                value={genreFilter}
                onChange={setGenreFilter}
                options={genreOptions}
              />
            ) : null}
            {hasFilters ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSearch('')
                  setPlatformFilter('')
                  setGenreFilter('')
                }}
              >
                Clear filters
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <Panel
        title="Game catalogue"
        meta={
          hasFilters
            ? `Showing ${filteredGames.length} of ${games.length}`
            : `${games.length} total`
        }
      >
        {loading && games.length === 0 ? (
          <div className="gc-games-grid" aria-busy="true" aria-label="Loading games">
            {[1, 2, 3].map((slot) => (
              <div key={slot} className="gc-game-card gc-game-card-skeleton">
                <div className="gc-game-cover" />
                <div className="gc-game-body">
                  <div className="gc-skeleton-line gc-skeleton-title" />
                  <div className="gc-skeleton-line gc-skeleton-meta" />
                </div>
              </div>
            ))}
          </div>
        ) : error && games.length === 0 ? (
          <EmptyState
            title="Could not load games"
            description="Check the GameCut API connection and retry loading the catalogue."
            action={
              <button type="button" className="btn btn-secondary" onClick={() => void onRetry()}>
                Retry
              </button>
            }
          />
        ) : games.length === 0 ? (
          <EmptyState
            title="No games in your catalogue yet"
            description="Add a game to organize recordings and select it when creating GameCut projects."
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setFormState({ open: true, game: null })}
              >
                <Plus size={14} /> Add Game
              </button>
            }
          />
        ) : filteredGames.length === 0 ? (
          <EmptyState
            title="No matching games"
            description="Try adjusting your search or filter criteria."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch('')
                  setPlatformFilter('')
                  setGenreFilter('')
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <div className="gc-games-grid">
            {filteredGames.map((game) => (
              <article key={game.id} className="gc-game-card">
                <GameCoverThumb game={game} />
                <div className="gc-game-body">
                  <div className="gc-game-head">
                    <div className="gc-game-title-group">
                      <button
                        type="button"
                        className="text-btn gc-game-title"
                        onClick={() => setFormState({ open: true, game })}
                      >
                        {game.title}
                      </button>
                      <span className="gc-game-slug tabular">{game.slug}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      aria-label={`Edit ${game.title}`}
                      onClick={() => setFormState({ open: true, game })}
                    >
                      <Pencil size={12} /> Edit
                    </button>
                  </div>

                  <div className="gc-game-meta">
                    {game.platform ? <span>{game.platform}</span> : null}
                    {game.genre ? <span>{game.genre}</span> : null}
                    {game.release_year ? <span className="tabular">{game.release_year}</span> : null}
                    {!game.platform && !game.genre && !game.release_year ? (
                      <span className="muted-cell">No metadata set</span>
                    ) : null}
                  </div>

                  {game.developer ? (
                    <p className="gc-game-dev">Developer: {game.developer}</p>
                  ) : null}

                  {game.description ? (
                    <p className="gc-game-desc">{game.description}</p>
                  ) : null}

                  {game.default_tags && game.default_tags.length > 0 ? (
                    <div className="gc-game-tags" aria-label="Default tags">
                      {game.default_tags.map((tag) => (
                        <span key={tag} className="gc-game-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>

      {formState.open ? (
        <GameFormModal
          game={formState.game}
          existingSlugs={existingSlugs}
          onClose={() => setFormState({ open: false, game: null })}
          onSaved={async () => {
            await onRefresh()
          }}
        />
      ) : null}
    </div>
  )
}

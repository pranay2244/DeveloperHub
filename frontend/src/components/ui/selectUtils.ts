import type { BackendGame } from '../../types/domain'

export interface SelectOption {
  value: string
  label: string
  description?: string
  searchText?: string
  disabled?: boolean
}

export function filterSelectOptions(options: SelectOption[], query: string): SelectOption[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return options
  return options.filter((opt) => {
    const haystack = `${opt.label} ${opt.description ?? ''} ${opt.searchText ?? ''}`.toLowerCase()
    return haystack.includes(normalized)
  })
}

export function buildGameSelectOptions(
  games: ReadonlyArray<
    Pick<BackendGame, 'id' | 'title' | 'slug' | 'platform' | 'genre' | 'developer' | 'release_year'>
  >,
): SelectOption[] {
  return games.map((game) => {
    const metaParts = [
      game.platform?.trim() || null,
      game.genre?.trim() || null,
      game.release_year !== null && game.release_year !== undefined
        ? String(game.release_year)
        : null,
    ].filter((part): part is string => Boolean(part))
    const searchParts = [game.slug, game.developer ?? ''].filter(Boolean)
    return {
      value: String(game.id),
      label: game.title,
      description: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
      searchText: searchParts.length > 0 ? searchParts.join(' ') : undefined,
    }
  })
}

export function resolveOptionDisplayLabel(
  options: SelectOption[],
  value: string,
  fallbackLabel?: string,
): string | null {
  if (!value) return null
  const found = options.find((opt) => opt.value === value)
  if (found) return found.label
  const cleanedFallback = fallbackLabel?.trim()
  return cleanedFallback ? cleanedFallback : null
}

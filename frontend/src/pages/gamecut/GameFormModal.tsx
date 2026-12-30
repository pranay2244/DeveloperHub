import { useEffect, useMemo, useRef, useState } from 'react'
import { Gamepad2, ImagePlus, Link2, Trash2, Upload } from 'lucide-react'
import { Modal } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import {
  GAME_IMAGE_ACCEPT_ATTRIBUTE,
  MAX_GAME_IMAGE_BYTES,
  formatDefaultTagsInput,
  formatFileSizeBytes,
  normalizeSafeHttpImageUrl,
  parseDefaultTagsInput,
  resolveGameImageUrl,
  slugifyGameTitle,
  validateGameImageFile,
  validateGameImageUrl,
  validateGameSlug,
} from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import type { BackendGame } from '../../types/domain'

type ImageMode = 'keep' | 'url' | 'upload' | 'remove'

function toSafePreviewImgSrc(
  imageMode: ImageMode,
  externalImageUrl: string,
  filePreviewUrl: string | null,
  existingImageUrl: string | null,
): string | null {
  if (imageMode === 'remove') return null
  if (imageMode === 'upload') {
    if (!filePreviewUrl || !filePreviewUrl.startsWith('blob:')) return null
    try {
      const parsed = new URL(filePreviewUrl)
      return parsed.protocol === 'blob:' ? parsed.href : null
    } catch {
      return null
    }
  }
  if (imageMode === 'url') {
    return normalizeSafeHttpImageUrl(externalImageUrl)
  }
  if (!existingImageUrl) return null
  if (/^\/api\/gamecut\/games\/\d+\/image(?:\?v=[a-zA-Z0-9._%-]+)?$/.test(existingImageUrl)) {
    return existingImageUrl
  }
  return normalizeSafeHttpImageUrl(existingImageUrl)
}

function formatGameError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return err.message || 'A game with this slug already exists.'
    if (err.status === 413) return `Image too large: ${err.message}`
    if (err.status === 415) return `Unsupported image: ${err.message}`
    return err.message
  }
  return err instanceof Error ? err.message : String(err)
}

export function GameFormModal({
  game,
  existingSlugs,
  onClose,
  onSaved,
}: {
  game: BackendGame | null
  existingSlugs: ReadonlySet<string>
  onClose: () => void
  onSaved: (saved: BackendGame) => Promise<void> | void
}) {
  // Tracks the saved record if a create succeeded but a follow-up image upload failed.
  const [activeGame, setActiveGame] = useState<BackendGame | null>(game)
  const isEditing = activeGame !== null

  const [title, setTitle] = useState(game?.title ?? '')
  const [slug, setSlug] = useState(game?.slug ?? '')
  const [slugTouched, setSlugTouched] = useState(Boolean(game))
  const [platform, setPlatform] = useState(game?.platform ?? '')
  const [genre, setGenre] = useState(game?.genre ?? '')
  const [developer, setDeveloper] = useState(game?.developer ?? '')
  const [releaseYear, setReleaseYear] = useState(
    game?.release_year !== null && game?.release_year !== undefined
      ? String(game.release_year)
      : '',
  )
  const [description, setDescription] = useState(game?.description ?? '')
  const [defaultTags, setDefaultTags] = useState(formatDefaultTagsInput(game?.default_tags))

  const existingImageUrl = activeGame ? resolveGameImageUrl(activeGame) : null
  const [imageMode, setImageMode] = useState<ImageMode>(() => {
    if (!game) return 'url'
    return 'keep'
  })
  const [externalImageUrl, setExternalImageUrl] = useState(game?.image_url ?? '')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null)
  const [fileError, setFileError] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [infoMessage, setInfoMessage] = useState('')

  useEffect(() => {
    if (!selectedFile) {
      setFilePreviewUrl(null)
      return
    }
    const objectUrl = URL.createObjectURL(selectedFile)
    setFilePreviewUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [selectedFile])

  const normalizedSlug = slug.trim().toLowerCase()
  const slugValidationError = useMemo(() => {
    if (!slug.trim()) return isEditing ? 'Slug is required.' : ''
    const syntaxError = validateGameSlug(slug)
    if (syntaxError) return syntaxError
    const ownSlug = activeGame?.slug.toLowerCase() ?? ''
    if (normalizedSlug !== ownSlug && existingSlugs.has(normalizedSlug)) {
      return `Slug "${normalizedSlug}" is already used by another game. Choose a unique slug.`
    }
    return ''
  }, [slug, normalizedSlug, isEditing, activeGame, existingSlugs])

  const urlValidationError = useMemo(() => {
    if (imageMode !== 'url') return ''
    return validateGameImageUrl(externalImageUrl) ?? ''
  }, [imageMode, externalImageUrl])

  const releaseYearError = useMemo(() => {
    const trimmed = releaseYear.trim()
    if (!trimmed) return ''
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed)) return 'Release year must be a whole number.'
    if (parsed < 1950 || parsed > 2100) return 'Release year must be between 1950 and 2100.'
    return ''
  }, [releaseYear])

  const activePreviewUrl = useMemo(
    () => toSafePreviewImgSrc(imageMode, externalImageUrl, filePreviewUrl, existingImageUrl),
    [imageMode, externalImageUrl, filePreviewUrl, existingImageUrl],
  )

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle)
    if (!isEditing && !slugTouched) {
      setSlug(slugifyGameTitle(nextTitle))
    }
  }

  const handleSlugChange = (nextSlug: string) => {
    setSlugTouched(true)
    setSlug(nextSlug)
  }

  const handleFileChange = (file: File | null) => {
    setError('')
    if (!file) {
      setSelectedFile(null)
      setFileError('')
      return
    }
    const validationErr = validateGameImageFile(file)
    if (validationErr) {
      setSelectedFile(null)
      setFileError(validationErr)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    setFileError('')
    setSelectedFile(file)
  }

  const handleSubmit = async () => {
    if (submitting) return
    setError('')
    setInfoMessage('')

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('Game title is required.')
      return
    }

    const candidateSlug = slug.trim() || slugifyGameTitle(trimmedTitle)
    const slugErr = validateGameSlug(candidateSlug)
    if (slugErr) {
      setError(slugErr)
      return
    }
    const ownSlug = activeGame?.slug.toLowerCase() ?? ''
    if (candidateSlug.toLowerCase() !== ownSlug && existingSlugs.has(candidateSlug.toLowerCase())) {
      setError(`A game with slug "${candidateSlug.toLowerCase()}" already exists. Choose a unique slug.`)
      return
    }

    if (releaseYearError) {
      setError(releaseYearError)
      return
    }
    if (imageMode === 'url' && urlValidationError) {
      setError(urlValidationError)
      return
    }
    if (imageMode === 'upload') {
      if (fileError) {
        setError(fileError)
        return
      }
      if (!selectedFile) {
        setError('Choose an image file to upload, or select another image option.')
        return
      }
    }

    const parsedYear = releaseYear.trim() ? Number(releaseYear.trim()) : null
    const parsedTags = parseDefaultTagsInput(defaultTags)

    setSubmitting(true)
    try {
      let saved: BackendGame

      if (!activeGame) {
        saved = await gameCutApi.createGame({
          title: trimmedTitle,
          slug: candidateSlug,
          platform: platform.trim() || null,
          genre: genre.trim() || null,
          developer: developer.trim() || null,
          release_year: parsedYear,
          description: description.trim() || null,
          default_tags: parsedTags,
          image_url: imageMode === 'url' ? externalImageUrl.trim() || null : null,
        })
        setActiveGame(saved)

        if (imageMode === 'upload' && selectedFile) {
          try {
            saved = await gameCutApi.uploadGameImage(saved.id, selectedFile)
            setActiveGame(saved)
          } catch (uploadErr) {
            await onSaved(saved)
            setInfoMessage(
              `Game "${saved.title}" was created, so you can retry the image upload below without creating a duplicate.`,
            )
            setError(`Image upload failed: ${formatGameError(uploadErr)}`)
            return
          }
        }
      } else {
        // Update metadata first so validation/duplicate-slug errors never mutate the existing image.
        const updatePayload: Parameters<typeof gameCutApi.updateGame>[1] = {
          title: trimmedTitle,
          slug: candidateSlug,
          platform: platform.trim() || null,
          genre: genre.trim() || null,
          developer: developer.trim() || null,
          release_year: parsedYear,
          description: description.trim() || null,
          default_tags: parsedTags,
        }

        if (imageMode === 'url') {
          updatePayload.image_url = externalImageUrl.trim() || null
          if (!updatePayload.image_url && activeGame.image_asset_key) {
            updatePayload.image_asset_key = null
          }
        } else if (imageMode === 'remove' && !activeGame.image_asset_key) {
          updatePayload.image_url = null
        }

        saved = await gameCutApi.updateGame(activeGame.id, updatePayload)
        setActiveGame(saved)

        if (imageMode === 'upload' && selectedFile) {
          try {
            saved = await gameCutApi.uploadGameImage(saved.id, selectedFile)
            setActiveGame(saved)
          } catch (uploadErr) {
            await onSaved(saved)
            setInfoMessage(
              'Game details were saved and the previous image was preserved.',
            )
            setError(`Image upload failed: ${formatGameError(uploadErr)}`)
            return
          }
        } else if (imageMode === 'remove' && activeGame.image_asset_key) {
          saved = await gameCutApi.deleteGameImage(saved.id)
          setActiveGame(saved)
        }
      }

      await onSaved(saved)
      onClose()
    } catch (err) {
      setError(formatGameError(err))
    } finally {
      setSubmitting(false)
    }
  }

  const canSubmit =
    !submitting &&
    Boolean(title.trim()) &&
    !slugValidationError &&
    !releaseYearError &&
    !urlValidationError &&
    !fileError

  return (
    <Modal
      title={isEditing ? `Edit ${activeGame.title}` : 'Add Game'}
      subtitle="GameCut Games Catalogue · /api/gamecut/games"
      onClose={onClose}
    >
      <form
        className="gc-modal-stack"
        onSubmit={(event) => {
          event.preventDefault()
          void handleSubmit()
        }}
      >
        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}
        {infoMessage ? (
          <div className="inline-notice" role="status">
            <span>{infoMessage}</span>
          </div>
        ) : null}

        <div className="form-grid">
          <label className="form-field form-span-2">
            <span>Game title *</span>
            <input
              value={title}
              placeholder="e.g. Elden Ring"
              maxLength={200}
              required
              autoFocus
              onChange={(e) => handleTitleChange(e.target.value)}
            />
          </label>

          <label className="form-field form-span-2">
            <span>Slug *</span>
            <input
              value={slug}
              placeholder="elden-ring"
              maxLength={120}
              className="tabular"
              onChange={(e) => handleSlugChange(e.target.value)}
            />
            {slugValidationError ? (
              <span className="gc-field-error">{slugValidationError}</span>
            ) : (
              <span className="gc-field-hint">
                URL-safe identifier auto-generated from title. Must be unique across games.
              </span>
            )}
          </label>

          <label className="form-field">
            <span>Platform</span>
            <input
              value={platform}
              placeholder="e.g. PC, PS5, Switch"
              maxLength={64}
              onChange={(e) => setPlatform(e.target.value)}
            />
          </label>

          <label className="form-field">
            <span>Genre</span>
            <input
              value={genre}
              placeholder="e.g. Action RPG"
              maxLength={100}
              onChange={(e) => setGenre(e.target.value)}
            />
          </label>

          <label className="form-field">
            <span>Developer</span>
            <input
              value={developer}
              placeholder="e.g. FromSoftware"
              maxLength={150}
              onChange={(e) => setDeveloper(e.target.value)}
            />
          </label>

          <label className="form-field">
            <span>Release year</span>
            <input
              type="number"
              min={1950}
              max={2100}
              step={1}
              value={releaseYear}
              placeholder="e.g. 2022"
              onChange={(e) => setReleaseYear(e.target.value)}
            />
            {releaseYearError ? <span className="gc-field-error">{releaseYearError}</span> : null}
          </label>

          <label className="form-field form-span-2">
            <span>Description</span>
            <textarea
              rows={3}
              value={description}
              placeholder="Optional notes about the game or series."
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          <label className="form-field form-span-2">
            <span>Default tags</span>
            <input
              value={defaultTags}
              placeholder="e.g. gameplay, boss-rush, walkthrough (comma-separated)"
              onChange={(e) => setDefaultTags(e.target.value)}
            />
          </label>
        </div>

        <div className="gc-image-section">
          <div className="gc-image-section-head">
            <span className="gc-image-section-label">Cover image (optional)</span>
            <div className="gc-image-mode-tabs" role="tablist" aria-label="Game image source">
              {isEditing ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={imageMode === 'keep'}
                  className={`btn btn-sm ${imageMode === 'keep' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setImageMode('keep')}
                >
                  Keep current
                </button>
              ) : null}
              <button
                type="button"
                role="tab"
                aria-selected={imageMode === 'url'}
                className={`btn btn-sm ${imageMode === 'url' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setImageMode('url')}
              >
                <Link2 size={12} /> Image URL
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={imageMode === 'upload'}
                className={`btn btn-sm ${imageMode === 'upload' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setImageMode('upload')}
              >
                <Upload size={12} /> Upload file
              </button>
              {isEditing && existingImageUrl ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={imageMode === 'remove'}
                  className={`btn btn-sm ${imageMode === 'remove' ? 'btn-danger' : 'btn-secondary'}`}
                  onClick={() => setImageMode('remove')}
                >
                  <Trash2 size={12} /> Remove
                </button>
              ) : null}
            </div>
          </div>

          <div className="gc-image-editor-body">
            <div className="gc-image-preview-frame" aria-label="Cover image preview">
              {activePreviewUrl ? (
                <img
                  src={activePreviewUrl}
                  alt={title ? `${title} cover preview` : 'Game cover preview'}
                  className="gc-image-preview"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="gc-image-placeholder">
                  <Gamepad2 size={24} />
                  <span>{imageMode === 'remove' ? 'Image will be removed' : 'No image'}</span>
                </div>
              )}
            </div>

            <div className="gc-image-controls">
              {imageMode === 'keep' ? (
                <p className="vr-note">
                  {activeGame?.image_asset_key
                    ? 'Current uploaded image stored in managed media storage will be preserved.'
                    : activeGame?.image_url
                      ? 'Current external image URL will be preserved.'
                      : 'No cover image is currently attached.'}
                </p>
              ) : null}

              {imageMode === 'url' ? (
                <label className="form-field">
                  <span>External image URL</span>
                  <input
                    type="url"
                    value={externalImageUrl}
                    placeholder="https://example.com/cover.jpg"
                    maxLength={2048}
                    onChange={(e) => setExternalImageUrl(e.target.value)}
                  />
                  {urlValidationError ? (
                    <span className="gc-field-error">{urlValidationError}</span>
                  ) : (
                    <span className="gc-field-hint">
                      Must be an http:// or https:// URL. Local computer paths are not allowed.
                    </span>
                  )}
                </label>
              ) : null}

              {imageMode === 'upload' ? (
                <div className="form-field">
                  <span>Choose image file</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={GAME_IMAGE_ACCEPT_ATTRIBUTE}
                    aria-label="Upload game cover image"
                    onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                  />
                  {selectedFile ? (
                    <span className="gc-field-hint">
                      <ImagePlus size={12} className="inline-icon" /> {selectedFile.name} (
                      {formatFileSizeBytes(selectedFile.size)})
                    </span>
                  ) : (
                    <span className="gc-field-hint">
                      JPEG, PNG, WebP, or GIF up to {formatFileSizeBytes(MAX_GAME_IMAGE_BYTES)}. Stored
                      safely in managed media storage.
                    </span>
                  )}
                  {fileError ? <span className="gc-field-error">{fileError}</span> : null}
                </div>
              ) : null}

              {imageMode === 'remove' ? (
                <p className="vr-note">
                  The cover image will be detached when you save. Managed files are deleted only if no
                  other game record references them.
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="modal-actions">
          <div className="modal-actions-spacer" />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={submitting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            {submitting ? 'Saving...' : isEditing ? 'Save changes' : 'Add game'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

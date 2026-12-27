
export type ContentType = 'long_form' | 'short' | 'demo'

export type ContentStatus =
  | 'idea'
  | 'planned'
  | 'in_production'
  | 'completed'
  | 'published'
  | 'archived'

export interface ContentPiece {
  id: number
  topic_id: number
  title: string
  description: string | null
  content_type: ContentType
  target_duration_seconds: number | null
  status: ContentStatus
  created_at: string
  updated_at: string
}

export interface ContentPieceCreate {
  topic_id: number
  title: string
  description: string | null
  content_type: ContentType
  target_duration_seconds: number | null
}

export type ContentPieceUpdate = Partial<ContentPieceCreate> & {
  status?: ContentStatus
}

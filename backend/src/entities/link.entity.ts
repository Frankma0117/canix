export const LINK_KINDS = ['video', 'article', 'product', 'other'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  video: 'video',
  article: 'artículo',
  product: 'producto',
  other: 'otro',
};

export function normalizeLinkKind(v: unknown): LinkKind | null {
  const s = String(v ?? '').trim().toLowerCase();
  return (LINK_KINDS as readonly string[]).includes(s) ? (s as LinkKind) : null;
}

export interface Link {
  id: number;
  user_id: number;
  category_id: number | null;
  url: string;
  title: string | null;
  description: string | null;
  summary: string | null;
  keywords: string | null;
  kind: LinkKind | null;
  fetched_at: string | null;
  used_count: number;
  last_used_at: string | null;
  created_at: string;
}

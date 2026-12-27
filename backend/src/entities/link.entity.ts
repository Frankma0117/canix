export interface Link {
  id: number;
  user_id: number;
  category_id: number | null;
  url: string;
  title: string | null;
  description: string | null;
  summary: string | null;
  keywords: string | null;
  fetched_at: string | null;
  used_count: number;
  last_used_at: string | null;
  created_at: string;
}

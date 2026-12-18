# Admin frontend handoff

Development-only route: /admin-preview. Uses fictional local state, no personal data. Test category switching, search, status filters, status updates, resource/service add and edit, empty results, keyboard and mobile layouts. Production route deliberately unavailable. Binaya must integrate authenticated server-side admin authorization, Supabase queries, validation and RLS before exposing actual admin routes. Map status values to agreed database schema. No persistence or real authentication implemented.

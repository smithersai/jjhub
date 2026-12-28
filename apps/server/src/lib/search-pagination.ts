type SearchPage = { cursor: string; limit: number; error?: string };

function positiveInteger(value: string): number | null {
  const n = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(n) && n > 0 ? n : null;
}

// Search clients use both page + limit and legacy page + per_page. Keep
// explicit cursors authoritative and preserve the existing 100-item cap.
export function parseSearchPagination(query: URLSearchParams): SearchPage {
  const invalid = (field: string): SearchPage => ({
    cursor: "", limit: 0, error: `invalid ${field} value`,
  });
  const rawLimit = query.get("limit")?.trim() ?? "30";
  const limit = positiveInteger(rawLimit);
  if (limit === null) return invalid("limit");

  const cursor = query.get("cursor");
  if (cursor !== null) return { cursor: cursor.trim(), limit: Math.min(limit, 100) };

  const perPage = positiveInteger(query.get("per_page")?.trim() ?? rawLimit);
  if (perPage === null) return invalid("per_page");
  const page = positiveInteger(query.get("page")?.trim() ?? "1");
  if (page === null) return invalid("page");
  const size = Math.min(perPage, 100);
  const offset = (page - 1) * size;
  if (!Number.isSafeInteger(offset)) return invalid("page");
  return { cursor: offset === 0 ? "" : String(offset), limit: size };
}

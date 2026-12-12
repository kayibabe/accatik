import type { SavedTicket } from '../types/fixtures.ts';

/**
 * The local slip archive, stored one key per slip.
 *
 * It used to be a single array under one key: every tab wrote that array back
 * in full, so a slip saved in one tab was silently dropped the moment a second
 * tab wrote its own copy. With a key per slip a tab only ever writes the slip
 * it actually changed, a delete is a key removal the other tab sees as a
 * storage event, and neither tab can clobber the other's work.
 */
export const SAVED_TICKET_KEY_PREFIX = 'matchslip_saved_ticket_v1:';

/** The pre-split single-array slot: read once to migrate, then retired. */
export const SAVED_TICKETS_LEGACY_KEY = 'matchslip_saved_tickets_v1';

/** The slice of Storage this archive needs; keeps the module testable. */
export interface TicketStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function createdAtMs(ticket: SavedTicket): number {
  const parsed = Date.parse(ticket.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Newest first — the order the archive has always been kept in. */
function sortNewestFirst(tickets: SavedTicket[]): SavedTicket[] {
  return [...tickets].sort((a, b) => createdAtMs(b) - createdAtMs(a));
}

function ticketKey(id: string): string {
  return `${SAVED_TICKET_KEY_PREFIX}${id}`;
}

function parseTicket(raw: string | null): SavedTicket | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const ticket = parsed as SavedTicket;
    return typeof ticket.id === 'string' ? ticket : null;
  } catch {
    return null;
  }
}

function parseTicketList(raw: string): SavedTicket[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedTicket[]) : null;
  } catch {
    return null;
  }
}

/** Ids of the per-slip keys currently on disk. */
function perKeyIds(storage: TicketStorage): Set<string> {
  const ids = new Set<string>();
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(SAVED_TICKET_KEY_PREFIX)) {
      ids.add(key.slice(SAVED_TICKET_KEY_PREFIX.length));
    }
  }
  return ids;
}

/**
 * Every slip on disk, newest first.
 *
 * Returns null when storage cannot be read at all: an unreadable archive must
 * never be mistaken for an empty one, or the next save would write over slips
 * this tab simply cannot see. A single unreadable slip is skipped instead, so
 * one corrupt entry cannot hide the rest.
 */
export function readPersistedTickets(storage: TicketStorage): SavedTicket[] | null {
  try {
    const byId = new Map<string, SavedTicket>();

    for (const id of perKeyIds(storage)) {
      const ticket = parseTicket(storage.getItem(ticketKey(id)));
      if (ticket) byId.set(ticket.id, ticket);
    }

    // A never-migrated archive still keeps its slips in the legacy array.
    const legacyRaw = storage.getItem(SAVED_TICKETS_LEGACY_KEY);
    if (legacyRaw !== null) {
      const legacy = parseTicketList(legacyRaw);
      if (!legacy) return null;
      for (const ticket of legacy) {
        if (!byId.has(ticket.id)) byId.set(ticket.id, ticket);
      }
    }

    return sortNewestFirst([...byId.values()]);
  } catch {
    return null;
  }
}

/**
 * Split a legacy single-array archive into one key per slip, then retire the
 * array slot. Existing per-slip keys win: they are the newer copy of a slip
 * that is immutable once saved. Never destructive — the legacy slot is only
 * removed once every slip it holds has a key of its own.
 */
export function migrateLegacyArchive(storage: TicketStorage): void {
  let legacyRaw: string | null;
  try {
    legacyRaw = storage.getItem(SAVED_TICKETS_LEGACY_KEY);
  } catch {
    return;
  }
  if (legacyRaw === null) return;

  const legacy = parseTicketList(legacyRaw);
  if (!legacy) return; // Leave corrupt data in place rather than destroy it.

  try {
    const existing = perKeyIds(storage);
    for (const ticket of legacy) {
      if (existing.has(ticket.id)) continue;
      storage.setItem(ticketKey(ticket.id), JSON.stringify(ticket));
    }
    storage.removeItem(SAVED_TICKETS_LEGACY_KEY);
  } catch {
    // A partial migration is safe: reads fold the legacy slot in until the
    // next attempt finishes the job.
  }
}

/**
 * Write this tab's archive to disk, one key per slip, and return the ids it
 * now knows about.
 *
 * Only slips this tab has previously held are ever removed, and a known key
 * that has vanished is left alone rather than rewritten: it was deleted by
 * another tab, and the storage event for that removal is what clears it here.
 * A key this tab has never seen belongs to another tab and is never touched,
 * so writing here can only ever add or update this tab's own slips.
 */
export function syncPersistedTickets(
  storage: TicketStorage,
  tickets: readonly SavedTicket[],
  knownIds: ReadonlySet<string>
): Set<string> {
  const known = new Set(knownIds);
  const desired = new Map(
    tickets.map((ticket) => [ticket.id, JSON.stringify(ticket)] as const)
  );

  for (const id of known) {
    if (!desired.has(id)) {
      try {
        storage.removeItem(ticketKey(id));
      } catch {
        // Quota or access errors leave the slip in place; it is deletable later.
      }
    }
  }

  for (const [id, raw] of desired) {
    try {
      const onDisk = storage.getItem(ticketKey(id));
      if (onDisk === raw) continue;
      // Gone from disk while we still hold it: another tab deleted it, so do
      // not resurrect it — the removal event will catch this tab up.
      if (onDisk === null && known.has(id)) continue;
      storage.setItem(ticketKey(id), raw);
    } catch {
      // Ignore quota errors; the next change retries the write.
    }
  }

  for (const id of desired.keys()) known.add(id);
  return known;
}

/**
 * Fold another tab's write into this tab's archive.
 *
 * Returns the updated list, or null when the event is not about a slip this
 * tab should act on — an unrelated key, another build's legacy array write, a
 * malformed payload, or a deletion of a slip this tab never held.
 */
export function applyTicketStorageEvent(
  local: readonly SavedTicket[],
  key: string | null,
  newValue: string | null
): SavedTicket[] | null {
  if (key === null || !key.startsWith(SAVED_TICKET_KEY_PREFIX)) return null;
  const id = key.slice(SAVED_TICKET_KEY_PREFIX.length);
  if (!id) return null;

  if (newValue === null) {
    const index = local.findIndex((ticket) => ticket.id === id);
    return index === -1 ? null : local.filter((ticket) => ticket.id !== id);
  }

  const incoming = parseTicket(newValue);
  if (!incoming || incoming.id !== id) return null;

  const index = local.findIndex((ticket) => ticket.id === id);
  if (index === -1) return sortNewestFirst([...local, incoming]);

  const next = local.slice();
  next[index] = incoming;
  return sortNewestFirst(next);
}

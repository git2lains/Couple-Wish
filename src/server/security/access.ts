/**
 * Shared authorization helpers for wishes, logs and backup imports.
 *
 * The rules implemented here are the single source of truth for "who may see
 * / change what" and are shared by the Express routes (`src/server/routes/*`)
 * and the Cloudflare Worker (`src/server/worker-app.ts`).
 *
 * Core rule: a wish (and therefore its fulfillment logs) is visible to its
 * creator and to the creator's partner - and to nobody else. Only the creator
 * may mutate the wish.
 */

/** Reads a field from a row, tolerating camelCase and snake_case schemas. */
function readField(row: any, camel: string, snake: string): any {
  if (!row || typeof row !== 'object') return undefined;
  if (row[camel] !== undefined && row[camel] !== null) return row[camel];
  if (row[snake] !== undefined && row[snake] !== null) return row[snake];
  return undefined;
}

function readId(row: any, camel: string, snake: string): string | null {
  const value = readField(row, camel, snake);
  if (value === undefined || value === null) return null;
  const asString = String(value);
  return asString === '' ? null : asString;
}

/**
 * Returns the couple member ids of the given user: the user itself plus the
 * partner id when the user is already paired. The partner id is omitted when
 * it is falsy.
 *
 * `user` is the user record (`{ partnerId }`); a plain partner id string is
 * accepted as well so callers can pass either form.
 */
export function getCoupleIds(userId: string, user: any): string[] {
  const ids: string[] = [];
  if (userId) ids.push(String(userId));

  let partnerId: any = null;
  if (user && typeof user === 'object') {
    partnerId = user.partnerId;
  } else if (typeof user === 'string') {
    partnerId = user;
  }

  const partner = partnerId ? String(partnerId) : '';
  if (partner && !ids.includes(partner)) ids.push(partner);
  return ids;
}

/** True when the given user created the wish. */
export function isWishOwner(wish: any, userId: string): boolean {
  if (!wish || !userId) return false;
  const creatorId = readId(wish, 'creatorId', 'creatorid');
  return creatorId !== null && creatorId === String(userId);
}

/**
 * True when the user is allowed to READ the wish: the creator or the
 * partner of the requesting user.
 */
export function canViewWish(wish: any, userId: string, partnerId?: string | null): boolean {
  if (!wish || !userId) return false;
  if (isWishOwner(wish, userId)) return true;
  if (!partnerId) return false;
  const creatorId = readId(wish, 'creatorId', 'creatorid');
  return creatorId !== null && creatorId === String(partnerId);
}

/**
 * True when the user is allowed to MODIFY the wish (status, actual time,
 * actual cost). Only the creator qualifies - the partner may fulfil a wish but
 * must never rewrite its bookkeeping.
 */
export function canModifyWish(wish: any, userId: string): boolean {
  return isWishOwner(wish, userId);
}

/**
 * True when the user is allowed to read or attach fulfillment logs of the
 * wish: the creator or the partner.
 */
export function canViewWishLogs(wish: any, userId: string, partnerId?: string | null): boolean {
  return canViewWish(wish, userId, partnerId);
}

/**
 * Backup filter for wishes. Rows whose `creatorId` is not part of
 * `allowedUserIds` are DROPPED (never rewritten) so that an imported archive
 * can never inject or overwrite wishes of foreign accounts.
 */
export function filterBackupWishes(wishes: any[], allowedUserIds: string[]): any[] {
  if (!Array.isArray(wishes)) return [];
  const allowed = new Set((allowedUserIds || []).filter(Boolean).map((id) => String(id)));
  return wishes.filter((wish: any) => {
    const creatorId = readId(wish, 'creatorId', 'creatorid');
    return creatorId !== null && allowed.has(creatorId);
  });
}

/**
 * Backup filter for fulfillment logs. A log is kept only when its author is
 * allowed AND it belongs to one of the allowed wishes.
 */
export function filterBackupLogs(
  logs: any[],
  allowedUserIds: string[],
  allowedWishIds: string[]
): any[] {
  if (!Array.isArray(logs)) return [];
  const allowed = new Set((allowedUserIds || []).filter(Boolean).map((id) => String(id)));
  const allowedWishes = new Set((allowedWishIds || []).filter(Boolean).map((id) => String(id)));
  return logs.filter((log: any) => {
    const authorId = readId(log, 'authorId', 'authorid');
    if (authorId === null || !allowed.has(authorId)) return false;
    const wishId = readId(log, 'wishId', 'wishid');
    return wishId !== null && allowedWishes.has(wishId);
  });
}

/**
 * Backup filter for secrets. A secret is kept only when BOTH its author and
 * its target belong to the allowed accounts.
 */
export function filterBackupSecrets(secrets: any[], allowedUserIds: string[]): any[] {
  if (!Array.isArray(secrets)) return [];
  const allowed = new Set((allowedUserIds || []).filter(Boolean).map((id) => String(id)));
  return secrets.filter((secret: any) => {
    const authorId = readId(secret, 'authorId', 'authorid');
    const targetId = readId(secret, 'targetId', 'targetid');
    return (
      authorId !== null &&
      targetId !== null &&
      allowed.has(authorId) &&
      allowed.has(targetId)
    );
  });
}

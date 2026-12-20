export interface PortalLocationLike {
  pathname?: string
  search?: string
  hash?: string
}

export interface PortalRouteAccessResult {
  allowed: boolean
  targetId: string
  reason: 'ok' | 'owner_only' | 'offline' | 'forbidden'
  message: string
}

export function normalizePortalRoute(raw: string): string
export function extractRequestedPortalRoute(loc?: PortalLocationLike | null): string
export function resolvePortalRouteAccess(
  requestedId: string,
  options: { role: string; offline?: boolean; allowedIds: string[] },
): PortalRouteAccessResult

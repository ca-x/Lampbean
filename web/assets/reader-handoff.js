// The API returns the account's newest progress, ordered by server-stored HLC.
// Older locally cached checkpoints lack timestamps. With an empty progress outbox,
// the freshest online response can still be offered without discarding the local place.
export function samePlace(a, b) {
  return !!a && !!b && (a.page ?? a.section ?? 0) === (b.page ?? b.section ?? 0)
    && (a.para ?? 0) === (b.para ?? 0);
}

export function otherDevicePlace(local, remote, device, pending) {
  if (pending || !local?.locator || !remote?.locator || remote.device_id === device || samePlace(local.locator, remote.locator)) return;
  if (!Number.isFinite(remote.updated_at)) return;
  // The remote timestamp has second precision. On a tie the server's total order wins.
  if (Number.isFinite(local.updated_at) && remote.updated_at < local.updated_at) return;
  return remote.locator;
}

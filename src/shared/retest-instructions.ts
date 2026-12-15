export const retestInstructions =
  'For a host-dispatched PopAct retest, read the supplied packet and verify its SHA-256, the exact UTF-8 brief and the reference inputs. '
  + 'Proceed directly when the host confirmation is confirmed and its briefSha256 matches the current brief. '
  + 'If confirmation is missing, unconfirmed or stale, present the current brief and wait for confirmation. '
  + 'Resolve missing or mismatched inputs before building. Respect the confirmed scope for paid generation. '
  + 'Follow studio-scene-build and record per-item scores, actual routes and tool receipts before the first model write. '
  + 'Respect the brief’s asset reuse scope. When library reuse is allowed, record the actual list_local_models response. '
  + 'Record the returned generation profiles when checking image generation, and record a task ID only on submission. '
  + 'A missing query receipt leaves availability unknown.';

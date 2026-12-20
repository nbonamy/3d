// Leading slashes in scene manifests refer to the configured asset root.
// Absolute URLs, blob URLs and offline data URLs are already resolved.
export function assetURL(path, base = './') {
  if (typeof path !== 'string' || !path) throw TypeError('Expected a nonempty asset path')
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) return path
  const prefix = base && !base.endsWith('/') ? base + '/' : base
  return prefix + path.replace(/^\.?\//, '')
}

export async function readBuffer(url, compressed = false) {
  const response = await fetch(url)
  if (!response.ok) throw Error('Light data unavailable (' + response.status + ')')
  if (!compressed) return response.arrayBuffer()
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

// Generated defaults are values. Each distinct promise represents one asset,
// even if several material bindings share a cached texture.
export async function resolveAssets(assets, onProgress) {
  if (!onProgress) return Promise.all(assets)
  const pending = new Set(assets.filter((asset) => asset instanceof Promise))
  const total = pending.size
  let completed = 0
  async function report() {
    onProgress?.({ completed, total })
  }
  try {
    await Promise.all([
      report(),
      ...Array.from(pending, (asset) =>
        asset.finally(() => {
          completed++
          return report()
        }),
      ),
    ])
  } finally {
    // A failed request can leave other downloads in flight.
    onProgress = undefined
  }
  return Promise.all(assets)
}

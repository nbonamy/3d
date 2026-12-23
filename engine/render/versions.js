// Compare the binding itself as well as its upload version. Two buffers
// swapped in and out of the same slot can both be at version zero.
export function trackVersions() {
  const slots = new Map()
  return function changed(key, value, version = value?.version) {
    const entry = slots.get(key)
    if (!entry) {
      slots.set(key, { value, version })
      return true
    }
    if (entry.value === value && entry.version === version) return false
    entry.value = value
    entry.version = version
    return true
  }
}

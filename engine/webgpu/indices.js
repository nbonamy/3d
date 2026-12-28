// WebGL takes flat varyings from the last corner and WebGPU from the first.
// A cyclic permutation keeps the winding and every vertex attribute intact.
export function lastCornerFirst(src, dst, start = 0, end = src.length) {
  for (let i = start, j = 0; i + 2 < end; i += 3) {
    dst[j++] = src[i + 2]
    dst[j++] = src[i]
    dst[j++] = src[i + 1]
  }
}

export function updateTriangles(queue, entry, src, ranges) {
  // Both ends of a buffer write must be aligned to a four-byte word.
  // For 16-bit indices, work in pairs of triangles and pad the final word.
  const bytes = src.BYTES_PER_ELEMENT, word = 4 / bytes, step = word * 3
  function write(start, count) {
    if (!count) return
    const first = Math.floor(start / step) * step
    const end = Math.min(src.length, Math.ceil((start + count) / step) * step)
    const length = Math.ceil((end - first) / word) * word
    if (!entry.scratch || entry.scratch.length < length) entry.scratch = new src.constructor(length)
    lastCornerFirst(src, entry.scratch, first, end)
    queue.writeBuffer(entry.buffer, first * bytes, entry.scratch, 0, length)
  }
  if (ranges.length) {
    for (const { start, count } of ranges) write(start, count)
  } else write(0, src.length)
}

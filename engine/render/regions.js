// Only validated numeric literals and fixed axis names enter generated GLSL.
// Compile static spatial rules once, leaving interactive values as uniforms.
export function scalar(value) {
  if (!Number.isFinite(value)) throw TypeError('Expected a finite shader parameter')
  const s = String(value)
  return /[.e]/i.test(s) ? s : s + '.'
}

export function vector(values, n = 3) {
  if (values?.length !== n) throw TypeError('Expected a vector with ' + n + ' components')
  return `vec${n}(${Array.from(values, scalar).join(',')})`
}

// An omitted axis, or a null endpoint, is unbounded.
export function inside(point, bounds = {}) {
  const tests = []
  for (const [axis, pair] of Object.entries(bounds)) {
    if (!['x', 'y', 'z'].includes(axis) || !Array.isArray(pair) || pair.length !== 2)
      throw new TypeError('Invalid spatial bounds: ' + axis)
    const [lo, hi] = pair
    if (lo != null && hi != null && lo >= hi) throw new RangeError('Empty spatial bounds: ' + axis)
    if (lo != null) tests.push(`${point}.${axis}>=${scalar(lo)}`)
    if (hi != null) tests.push(`${point}.${axis}<${scalar(hi)}`)
  }
  return tests.length ? '(' + tests.join('&&') + ')' : 'true'
}
export function member(name, values = []) {
  if (!values.length) return 'false'
  return '(' + values.map((v) => name + '==' + scalar(v)).join('||') + ')'
}
export const lines = (items, fn) => (items ?? []).map(fn).join('\n')
export function indexOf(value, count) {
  if (!Number.isInteger(value) || value < 0 || value >= count)
    throw RangeError('Invalid index ' + value + ' for ' + count + ' entries')
  return value
}

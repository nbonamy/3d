import { Vector3 } from 'three'

const rad = Math.PI / 180
export const solstice = 23.44 * rad
const dayMs = 86400000
const j2000 = Date.UTC(2000, 0, 1, 12)
export function validDate(date) {
  if (
    typeof date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date < '1900-01-01' ||
    date > '2100-12-31'
  )
    return false
  const ms = Date.parse(date)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date
}
export function calendar(date) {
  const year = Number(date.slice(0, 4))
  const start = Date.UTC(year, 0, 1)
  return {
    year,
    ordinal: 1 + (Date.parse(date) - start) / dayMs,
    days: (Date.UTC(year + 1, 0, 1) - start) / dayMs,
  }
}
export function dateAt(year, ordinal) {
  return new Date(Date.UTC(year, 0, ordinal)).toISOString().slice(0, 10)
}

// US Naval Observatory, Computing Approximate Solar Coordinates.
// https://aa.usno.navy.mil/faq/sun_approx
// Positive equation of time means the sundial runs ahead of mean solar time.
function ephemeris(utc) {
  const days = (utc - j2000) / dayMs
  const anomaly = (357.529 + 0.98560028 * days) * rad
  const mean = (280.459 + 0.98564736 * days) * rad
  const ecliptic = mean + rad * (1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly))
  const obliquity = (23.439 - 0.00000036 * days) * rad
  const ra = Math.atan2(Math.cos(obliquity) * Math.sin(ecliptic), Math.cos(ecliptic))
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(ecliptic))
  const equation = (4 * Math.atan2(Math.sin(mean - ra), Math.cos(mean - ra))) / rad
  return { declination, equation }
}

// Standard atmospheric refraction near the horizon, in degrees. Blend it
// out below the horizon so twilight stays continuous when scrubbing.
function refraction(alt) {
  if (alt < -2 || alt > 85) return 0
  const tan = Math.tan(alt * rad)
  if (alt > 5) return (58.1 / tan - 0.07 / tan ** 3 + 0.000086 / tan ** 5) / 3600
  if (alt > -0.575) return (1735 + alt * (-518.2 + alt * (103.4 + alt * (-12.79 + alt * 0.711)))) / 3600
  return (-20.772 / tan / 3600) * Math.min(1, alt + 2)
}

// Latitude, east longitude and the bearing of the -Z axis are in degrees.
// Resolve civil time in the scene's time zone, independent of the viewer.
export function createSunPath({ latitude: lat, longitude, bearing = 0, timeZone: zone = 'UTC' }) {
  if (![lat, longitude, bearing].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(longitude) > 180)
    throw RangeError('Invalid sun path coordinates')
  const latitude = lat * rad,
    axis = bearing * rad
  // Hour angle is zero at solar transit, negative in the morning.
  function localSun(hourAngle, declination) {
    const meridian = Math.cos(declination) * Math.cos(hourAngle)
    const east = -Math.cos(declination) * Math.sin(hourAngle)
    const north = Math.sin(declination) * Math.cos(latitude) - meridian * Math.sin(latitude)
    const up = Math.sin(declination) * Math.sin(latitude) + meridian * Math.cos(latitude)
    return new Vector3(
      east * Math.cos(axis) - north * Math.sin(axis),
      up,
      -east * Math.sin(axis) - north * Math.cos(axis),
    )
  }

  function daylightAngle(declination, altitude = 0) {
    const x =
      (Math.sin(altitude) - Math.sin(latitude) * Math.sin(declination)) /
      (Math.cos(latitude) * Math.cos(declination))
    return Math.acos(Math.max(-1, Math.min(1, x)))
  }

  const dateFormat = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  function localDate(when = new Date()) {
    const parts = Object.fromEntries(dateFormat.formatToParts(when).map((p) => [p.type, p.value]))
    return [parts.year, parts.month, parts.day].join('-')
  }

  const offsets = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
  function offsetAt(time) {
    const name = offsets.formatToParts(time).find((p) => p.type === 'timeZoneName').value
    if (name === 'GMT') return 0
    const [, sign, hour, minute] = /^GMT([+-])(\d\d):(\d\d)/.exec(name)
    return (sign === '-' ? -1 : 1) * (Number(hour) * 60 + Number(minute))
  }
  // Use the first occurrence of a repeated time. For a spring gap, advance
  // the nonexistent wall time by the size of the transition.
  let cached
  function solarDay(date) {
    if (cached?.date === date) return cached
    if (!validDate(date)) throw RangeError('Invalid calendar date')
    const start = Date.parse(date)
    const earlyOffset = offsetAt(start - 16 * 3600000)
    const offset = offsetAt(start + 12 * 3600000 - earlyOffset * 60000)
    const lateOffset = offsetAt(start + 40 * 3600000)
    const meanNoon = 720 + offset - 4 * longitude
    // Iterate because declination and the equation of time change across the day.
    // At rise/set the upper limb is on the horizon with standard refraction.
    function crossing(sign) {
      let minute = meanNoon
      for (let i = 0; i < 3; i++) {
        const { equation, declination } = ephemeris(start + (minute - offset) * 60000)
        minute = meanNoon - equation + (sign * 4 * daylightAngle(declination, -0.83333 * rad)) / rad
      }
      return Math.round(minute + offsetAt(start + (minute - offset) * 60000) - offset)
    }
    cached = {
      date,
      start,
      earlyOffset,
      offset,
      lateOffset,
      sunrise: crossing(-1),
      noon: crossing(0),
      sunset: crossing(1),
    }
    return cached
  }

  function sunlightAt(date, minutes) {
    const day = solarDay(date)
    let offset = day.earlyOffset
    if (day.earlyOffset !== day.lateOffset) {
      const early = day.start + (minutes - day.earlyOffset) * 60000
      const late = day.start + (minutes - day.lateOffset) * 60000
      if (offsetAt(early) !== day.earlyOffset && offsetAt(late) === day.lateOffset) offset = day.lateOffset
    }
    const utc = minutes - offset
    const { declination, equation } = ephemeris(day.start + utc * 60000)
    const hourAngle = ((utc + equation + 4 * longitude - 720) * rad) / 4
    const direction = localSun(hourAngle, declination)
    const altitude = Math.asin(direction.y)
    const apparent = altitude + refraction(altitude / rad) * rad
    direction.multiplyScalar(Math.cos(apparent) / Math.max(1e-12, Math.cos(altitude)))
    direction.y = Math.sin(apparent)
    return {
      direction,
      phase: 0.5 + hourAngle / (2 * Math.max(1e-7, daylightAngle(declination))),
      season: Math.min(1, Math.max(-1, declination / solstice)),
    }
  }

  return { localSun, daylightAngle, localDate, solarDay, sunlightAt }
}

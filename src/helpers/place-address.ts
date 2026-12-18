import type { Place } from '../types/index.js'

const GPS_POINT_PREFIX = 'gps-point:'

export const isGpsPoint = (place?: Partial<Place> | null) =>
  typeof place?.id === 'string' && place.id.startsWith(GPS_POINT_PREFIX)

export const hasPostalAddress = (place?: Partial<Place> | null): place is Place =>
  typeof place?.id === 'string' && !!place.id.trim() && !isGpsPoint(place) &&
  typeof place.formattedAddress === 'string' && !!place.formattedAddress.trim()

export function makeGpsPoint(location: NonNullable<Place['location']>): Place {
  const { latitude, longitude } = location
  const coordinates = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
  return {
    id: GPS_POINT_PREFIX + coordinates,
    displayName: 'Gps-punt',
    formattedAddress: `Gps-punt · ${coordinates}`,
    location: { latitude, longitude }
  }
}

export function isValidJobPlace(place?: Partial<Place> | null): place is Place {
  if (!isGpsPoint(place)) return hasPostalAddress(place)
  const { latitude, longitude } = place?.location ?? {}
  return typeof latitude === 'number' && Math.abs(latitude) <= 90 &&
    typeof longitude === 'number' && Math.abs(longitude) <= 180
}

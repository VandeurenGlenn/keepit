import type { Place, WorkLocation } from '../../types/index.js'

export type GoogleGeocodeResponse = {
  status?: string
  results?: Array<{
    place_id?: string
    formatted_address?: string
    types?: string[]
    address_components?: Array<{ long_name?: string; types?: string[] }>
  }>
}

export const geocodeResponseToPlace = (
  data: GoogleGeocodeResponse,
  location: WorkLocation,
  requireStreetAddress = false
): Place | undefined => {
  if (data.status !== 'OK' || !Array.isArray(data.results)) return undefined
  const results = data.results.filter((item) => item?.place_id?.trim() && item.formatted_address?.trim())
  const result = results.find(item => item.types?.includes('street_address')) ||
    results.find(item => item.address_components?.some(component => component.types?.includes('street_number'))) ||
    (requireStreetAddress ? undefined : results[0])
  if (!result) return undefined

  const component = (type: string) =>
    result.address_components?.find((entry) => entry.types?.includes(type))?.long_name
  const street = component('route')
  const number = component('street_number')
  const locality = component('locality') || component('postal_town') || component('administrative_area_level_2')

  return {
    id: result.place_id,
    displayName: [street, number].filter(Boolean).join(' ') || locality || result.formatted_address,
    formattedAddress: result.formatted_address,
    location: {
      latitude: location.latitude,
      longitude: location.longitude
    }
  }
}

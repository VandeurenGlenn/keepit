import { config } from './config.js'
import { Place, TimelinePlace, WorkLocation } from '../../types/index.js'
import { readFile } from 'fs/promises'
import { appSettings, timelinePlaceCache, timelinePlaceCacheStore } from '../database/database.js'
import { findNearestPlaceCacheEntry, hasFreshPlaceContent } from './geo.js'
import { geocodeResponseToPlace, type GoogleGeocodeResponse } from './reverse-geocode.js'

let frontendApiKey: string | undefined

const getApiKey = async (): Promise<string | undefined> => {
  const configuredKey = process.env.KEEPIT_GOOGLE_PLACES_API_KEY || config.google?.placesApiKey
  if (configuredKey) return configuredKey
  if (frontendApiKey) return frontendApiKey

  try {
    const html = await readFile('./www/index.html', 'utf8')
    frontendApiKey = html.match(/\bkey\s*:\s*['"]([^'"]+)['"]/)?.[1]
    return frontendApiKey
  } catch {
    return undefined
  }
}

export const reverseGeocodeAddress = async (
  location: WorkLocation,
  apiKeyOverride?: string,
  preferences: { language?: string; region?: string; requireStreetAddress?: boolean } = {}
): Promise<Place | undefined> => {
  const apiKey = process.env.KEEPIT_GOOGLE_GEOCODING_API_KEY || config.google?.geocodingApiKey ||
    apiKeyOverride || (await getApiKey())
  if (!apiKey) {
    console.warn('[places] Reverse geocoding unavailable: no Google API key configured')
    return undefined
  }

  try {
    const params = new URLSearchParams({
      latlng: `${location.latitude},${location.longitude}`,
      key: apiKey,
      language: preferences.language || 'nl',
      region: preferences.region || 'be'
    })
    const response = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, { signal: AbortSignal.timeout(8_000) })
    if (!response.ok) {
      console.warn(`[places] Google Geocoding HTTP ${response.status}`)
      return undefined
    }
    const data = (await response.json()) as GoogleGeocodeResponse
    // Google also reports key, quota, and API restrictions in HTTP 200 responses.
    // Never log the request URL, credentials, or the user's coordinates.
    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      const code = typeof data.status === 'string' && /^[A-Z_]{1,40}$/.test(data.status) ? data.status : 'INVALID_RESPONSE'
      console.warn(`[places] Google Geocoding returned ${code}`)
    }
    return geocodeResponseToPlace(data, location, preferences.requireStreetAddress)
  } catch (error) {
    console.warn(error instanceof Error && error.name === 'TimeoutError'
      ? '[places] Google Geocoding timed out'
      : '[places] Google Geocoding request failed')
    return undefined
  }
}

const reverseGeocode = async (
  location: WorkLocation,
  apiKey: string
): Promise<TimelinePlace | undefined> => {
  const address = await reverseGeocodeAddress(location, apiKey, {
    region: appSettings.addressCountry?.toLowerCase()
  })
  if (!address) return undefined
  return {
    id: address.id,
    name: address.displayName,
    formattedAddress: address.formattedAddress,
    primaryType: 'address'
  }
}

export const findNearbyPlace = async (location: WorkLocation): Promise<TimelinePlace | undefined> => {
  const now = Date.now()
  const cached = findNearestPlaceCacheEntry(timelinePlaceCache, location)
  if (cached && hasFreshPlaceContent(cached.entry, now)) {
    cached.entry.lastUsedAt = now
    return cached.entry.place
  }
  const removedExpiredContent = Boolean(cached?.entry.place)
  if (cached?.entry.place) {
    delete cached.entry.place
    delete cached.entry.resolvedAt
  }

  const apiKey = await getApiKey()
  if (!apiKey) {
    if (removedExpiredContent) await timelinePlaceCacheStore.put(timelinePlaceCache)
    return undefined
  }

  let place: TimelinePlace | undefined
  try {
    const response = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.primaryType'
      },
      body: JSON.stringify({
        maxResultCount: 1,
        rankPreference: 'DISTANCE',
        languageCode: 'nl',
        regionCode: appSettings.addressCountry || 'BE',
        locationRestriction: {
          circle: {
            center: {
              latitude: location.latitude,
              longitude: location.longitude
            },
            radius: 120
          }
        }
      })
    })
    if (response.ok) {
      const data = (await response.json()) as {
        places?: Array<{
          id?: string
          displayName?: { text?: string }
          formattedAddress?: string
          primaryType?: string
        }>
      }
      const result = data.places?.[0]
      if (result?.displayName?.text) {
        place = {
          id: result.id,
          name: result.displayName.text,
          formattedAddress: result.formattedAddress,
          primaryType: result.primaryType
        }
      }
    } else {
      console.warn(`Places nearby search failed with ${response.status}`)
    }
  } catch (error) {
    console.warn('Places nearby search failed', error)
  }

  place ||= await reverseGeocode(location, apiKey)
  if (!place) {
    if (removedExpiredContent) await timelinePlaceCacheStore.put(timelinePlaceCache)
    return undefined
  }

  const cacheEntry = cached?.entry || { location, lastUsedAt: now }
  cacheEntry.location = location
  cacheEntry.placeId = place.id || cacheEntry.placeId
  cacheEntry.place = place
  cacheEntry.resolvedAt = now
  cacheEntry.lastUsedAt = now
  timelinePlaceCache[cached?.id || crypto.randomUUID()] = cacheEntry
  await timelinePlaceCacheStore.put(timelinePlaceCache)
  return place
}

export const findPlaceLocation = async (
  placeId: string
): Promise<Pick<WorkLocation, 'latitude' | 'longitude'> | undefined> => {
  const apiKey = await getApiKey()
  if (!apiKey || !placeId) return undefined

  try {
    const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'location'
      }
    })
    if (!response.ok) {
      console.warn(`Place details lookup failed with ${response.status}`)
      return undefined
    }
    const data = (await response.json()) as { location?: { latitude?: number; longitude?: number } }
    const latitude = Number(data.location?.latitude)
    const longitude = Number(data.location?.longitude)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined
    return { latitude, longitude }
  } catch (error) {
    console.warn('Place details lookup failed', error)
    return undefined
  }
}

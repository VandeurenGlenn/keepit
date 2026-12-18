import { html, css, LiteElement, property } from '@vandeurenglenn/lite'

import '@vandeurenglenn/lite-elements/icon.js'
import '@material/web/textfield/outlined-text-field.js'
import type { Place, WorkLocation } from '../../types/index.js'
import { api } from '../api/client.js'
import { getPlaceSearchSettings } from '../helpers/place-settings.js'
import { LatestOperation } from '../helpers/latest-operation.js'
import { hasPostalAddress, makeGpsPoint } from '../../helpers/place-address.js'

declare const google: typeof globalThis.google

export class DataInput extends LiteElement {
  @property({ type: String }) accessor label = ''
  @property({ type: String, attribute: 'display-label' }) accessor displayLabel = ''

  @property({ type: String }) accessor value = ''

  @property({ type: String }) accessor type: 'text' | 'number' | 'place' | 'select' = 'text'

  @property({ type: Array }) accessor options: Array<{ value: string; label: string }> = []

  @property({ type: Object }) accessor place: Place

  @property({ type: Boolean, attribute: 'current-location' }) accessor currentLocation = false
  @property({ type: Boolean, attribute: 'allow-gps-only' }) accessor allowGpsOnly = false

  @property({ type: Boolean }) accessor locating = false

  @property({ type: String }) accessor placeMessage = ''
  @property({ type: String }) accessor manualAddress = ''
  @property({ type: Object }) accessor gpsFallback: WorkLocation | undefined
  @property({ type: Object }) accessor gpsCandidate: Place | undefined

  timeout?: ReturnType<typeof setTimeout>
  suggestions: any[] = []
  autocompleteSessionToken?: any
  private readonly placeOperation = new LatestOperation()

  disconnectedCallback() {
    this.placeOperation.cancel()
    clearTimeout(this.timeout)
    this.locating = false
    this.autocompleteSessionToken = undefined
    this.renderSuggestions([])
    super.disconnectedCallback()
  }

  static styles = [
    css`
      :host {
        display: flex;
        flex-direction: column;
        width: 100%;
      }

      .input {
        display: flex;
        flex-direction: column;
        gap: 10px;
        width: 100%;
      }

      .address-input,.manual-address input { width:100%; min-width:0; min-height:46px; box-sizing:border-box; border:1px solid var(--app-border);
        border-radius:var(--app-radius-control); background:var(--app-panel-strong); color:var(--md-sys-color-on-surface); padding:9px 11px; font:inherit; font-size:16px; }
      .address-results { display:grid; border:1px solid var(--app-border); border-radius:12px; background:var(--md-sys-color-surface); overflow:hidden; }
      .address-result { display:grid; grid-template-columns:20px minmax(0,1fr); align-items:start; gap:9px; width:100%; min-height:48px;
        padding:9px 11px; border:0; text-align:left; font:inherit; background:none; color:var(--md-sys-color-on-surface); cursor:pointer; }
      .address-result + .address-result { border-top:1px solid var(--app-border); }
      .address-result:hover,.address-result:focus-visible { background:var(--app-accent-soft); outline:2px solid var(--app-accent-label); outline-offset:-2px; }
      .address-result span { min-width:0; overflow-wrap:anywhere; }
      .address-result strong,.address-result small { display:block; line-height:1.35; }
      .address-result small { margin-top:3px; color:var(--md-sys-color-on-surface-variant); font-size:.84rem; }
      .address-hint { margin:0; color:var(--md-sys-color-on-surface-variant); font-size:.8rem; }
      .manual-address { display:grid; gap:8px; padding:10px; border:1px solid var(--app-border); border-radius:12px; }
      .gps-preview { overflow-wrap:anywhere; }
      .gps-preview p { margin:0; }
      .gps-preview button,.place-actions button { padding-block:8px; text-align:left; }

      md-outlined-text-field {
        width: 100%;
        max-width: none;
      }

      .select-field {
        display: flex;
        flex-direction: column;
        gap: 7px;
        color: var(--md-sys-color-on-surface-variant);
        font-size: .78rem;
        font-weight: 700;
      }

      .select-field select {
        width: 100%;
        min-height: 56px;
        padding: 0 14px;
        box-sizing: border-box;
        border: 1px solid var(--app-border);
        border-radius: var(--app-radius-control);
        background: var(--app-panel-strong);
        color: var(--md-sys-color-on-surface);
        font: inherit;
      }

      custom-icon {
        margin-left: 0;
      }

      .selected-place,
      .place-message {
        margin: 0;
        padding: 12px 14px;
        border-radius: 16px;
        background: color-mix(in srgb, var(--app-accent) 10%, var(--app-panel) 90%);
        border: 1px solid color-mix(in srgb, var(--app-border) 80%, transparent 20%);
        color: var(--md-sys-color-on-surface-variant);
        line-height: 1.5;
      }

      .place-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }

      .current-location {
        min-height: 42px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 0 14px;
        border: 1px solid color-mix(in srgb, var(--app-accent) 42%, var(--app-border) 58%);
        border-radius: var(--app-radius-control);
        background: color-mix(in srgb, var(--app-accent) 10%, var(--app-panel) 90%);
        color: var(--app-accent-strong);
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }

      .current-location:hover:not(:disabled) {
        background: color-mix(in srgb, var(--app-accent) 16%, var(--app-panel) 84%);
      }

      .current-location:disabled {
        cursor: wait;
        opacity: 0.68;
      }

      .place-message {
        padding: 10px 12px;
        color: var(--md-sys-color-error);
        background: color-mix(in srgb, var(--md-sys-color-error) 9%, var(--app-panel) 91%);
        border-color: color-mix(in srgb, var(--md-sys-color-error) 36%, var(--app-border) 64%);
      }

    `
  ]

  _change = (e: Event) => {
    const value = (e.target as HTMLInputElement).value

    // Keep normal form values in sync immediately. Previously every value was
    // delayed by the places debounce, so a quick submit could send stale data.
    this.value = value
    if (this.type === 'place') this.place = undefined
    this.dispatchEvent(
      new CustomEvent('data-input-changed', {
        detail: { value: this.value, place: this.place },
        bubbles: true,
        composed: true
      })
    )

    if (this.type !== 'place') return

    clearTimeout(this.timeout)
    const signal = this.placeOperation.begin()
    this.locating = false
    this.placeMessage = ''
    if (this.gpsCandidate) this.clearGpsChoice()
    this.renderSuggestions([])
    const input = value.trim()
    if (input.length < 3) {
      this.autocompleteSessionToken = undefined
      return
    }
    this.timeout = setTimeout(async () => {
      try {
        const { AutocompleteSessionToken, AutocompleteSuggestion } = await google.maps.importLibrary('places')
        if (signal.aborted) return
        const preferences = await getPlaceSearchSettings()
        if (signal.aborted) return
        this.autocompleteSessionToken ||= new AutocompleteSessionToken()
        const request = {
          input,
          sessionToken: this.autocompleteSessionToken,
          ...(preferences.restrictedCountryCode ? { includedRegionCodes: [preferences.restrictedCountryCode] } : {}),
          language: preferences.language,
          region: preferences.countryCode,
          ...(this.gpsFallback ? { locationBias: { center: { lat: this.gpsFallback.latitude, lng: this.gpsFallback.longitude }, radius: 25_000 } } : {})
        }
        const response = await AutocompleteSuggestion.fetchAutocompleteSuggestions(request as any)
        if (signal.aborted) return
        const suggestions = response.suggestions.filter((suggestion) => suggestion.placePrediction)
        this.renderSuggestions(suggestions)
        this.placeMessage = suggestions.length
          ? ''
          : 'Geen adres gevonden. Voeg ook de gemeente of postcode toe.'
      } catch (error) {
        if (signal.aborted) return
        console.error('Adres zoeken mislukt:', error)
        this.renderSuggestions([])
        this.placeMessage = this.currentLocation
          ? 'Adres zoeken lukt momenteel niet. Probeer opnieuw of gebruik je huidige locatie.'
          : 'Adres zoeken lukt momenteel niet. Probeer het opnieuw.'
      }
    }, 300)
  }

  renderSuggestions(suggestions: any[]) {
    this.suggestions = suggestions.slice(0, 5)
    this.requestRender()
  }

  select = async (index: number) => {
    const prediction = this.suggestions[index]?.placePrediction
    if (!prediction) return
    const signal = this.placeOperation.begin()
    clearTimeout(this.timeout)
    this.locating = false
    this.renderSuggestions([])
    this.autocompleteSessionToken = undefined
    try {
      const { place } = await prediction.toPlace().fetchFields({
        fields: ['id', 'displayName', 'formattedAddress', 'location']
      })
      if (signal.aborted) return
      this.applyPlace({
        id: place.id,
        displayName: place.displayName,
        formattedAddress: place.formattedAddress,
        location: place.location ? { latitude: place.location.lat(), longitude: place.location.lng() } : undefined
      })
    } catch {
      if (!signal.aborted) this.placeMessage = 'Dit adres kon niet worden geladen. Zoek opnieuw of gebruik je huidige locatie als die optie beschikbaar is.'
    }
  }

  private applyPlace(place: Place) {
    if (!place?.id || !place.formattedAddress) throw new Error('Er is geen volledig adres gevonden.')
    this.place = place
    this.value = place.formattedAddress
    this.clearGpsChoice()
    this.renderSuggestions([])
    this.autocompleteSessionToken = undefined
    this.dispatchEvent(
      new CustomEvent('data-input-changed', {
        detail: { value: this.value, place: this.place },
        bubbles: true,
        composed: true
      })
    )
  }

  private clearGpsChoice() {
    this.gpsFallback = undefined
    this.gpsCandidate = undefined
    this.manualAddress = ''
    this.placeMessage = ''
  }

  useCurrentLocation = async () => {
    if (this.locating) return
    if (!('geolocation' in navigator)) {
      this.placeMessage = 'Deze browser ondersteunt geen huidige locatie.'
      return
    }

    this.locating = true
    this.clearGpsChoice()
    const signal = this.placeOperation.begin()
    clearTimeout(this.timeout)
    this.renderSuggestions([])
    try {
      const location = await new Promise<GeolocationPosition>((resolve, reject) => {
        const options = { timeout: 8_000, maximumAge: 30_000 }
        navigator.geolocation.getCurrentPosition(resolve, error => {
          if (signal.aborted || error.code === 1) reject(error)
          else navigator.geolocation.getCurrentPosition(resolve, reject, { ...options, enableHighAccuracy: true })
        }, { ...options, enableHighAccuracy: false })
      })
      if (signal.aborted) return
      const locationValue = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy,
        capturedAt: location.timestamp
      }
      this.gpsFallback = locationValue
      const preferences = await getPlaceSearchSettings()
      if (signal.aborted) return
      const place = await api.reverseGeocode(locationValue, { countryCode: preferences.countryCode, language: preferences.language },
      AbortSignal.any([signal, AbortSignal.timeout(12_000)]))
      if (signal.aborted) return
      if (!hasPostalAddress(place)) throw new Error('Geen adres gevonden.')
      this.gpsCandidate = place
    } catch (error) {
      if (signal.aborted) return
      const geolocationError = error as Partial<GeolocationPositionError> | undefined
      if (this.gpsFallback) {
        this.placeMessage = this.allowGpsOnly
          ? 'Geen adres gevonden bij je locatie. Gebruik het gps-punt als werflocatie of vul een adres in.'
          : 'Geen adres gevonden bij je locatie. Vul het adres in of zoek het hierboven.'
      } else if (geolocationError?.code === 1) {
        this.placeMessage = 'Locatietoegang is geweigerd. Sta locatie toe in je browser of zoek het adres.'
      } else if (geolocationError?.code === 2) {
        this.placeMessage = 'Je toestel heeft geen locatie gevonden. Probeer opnieuw of zoek het adres handmatig.'
      } else if (geolocationError?.code === 3 || (error instanceof Error && error.name === 'TimeoutError')) {
        this.placeMessage = 'Het ophalen van je huidige adres duurde te lang. Probeer opnieuw of zoek het adres handmatig.'
      } else {
        this.placeMessage = 'Je huidige adres kon niet worden opgehaald. Probeer opnieuw of zoek het adres handmatig.'
      }
    } finally {
      if (!signal.aborted) this.locating = false
    }
  }

  saveGpsAddress() {
    const address = this.manualAddress.trim()
    const gps = this.gpsFallback
    if (!gps || address.length < 5) return
    this.applyPlace({
      id: `gps:${gps.latitude.toFixed(6)},${gps.longitude.toFixed(6)}`,
      displayName: address,
      formattedAddress: address,
      location: { latitude: gps.latitude, longitude: gps.longitude }
    })
  }
  render() {
    const displayLabel = this.displayLabel || ({ name: 'Naam', place: 'Locatie', description: 'Omschrijving', telephone: 'Telefoon', customerId: 'Klant' } as Record<string, string>)[this.label] || this.label
    return html`
      <div class="input">
        ${this.type === 'select'
          ? html`<label class="select-field">${displayLabel}<select .value=${this.value} @change=${(event: Event) => this._change(event)}>${this.options.map((option) => html`<option value=${option.value}>${option.label}</option>`)}</select></label>`
          : this.type === 'place' ? html`<label class="select-field">${displayLabel}
              <input class="address-input" type="text" autocomplete="off" placeholder="Straat, huisnummer en gemeente"
                aria-describedby="address-hint" .value=${this.value} @input=${this._change}
                @keydown=${(event: KeyboardEvent) => {
                  if (event.key === 'ArrowDown' && this.suggestions.length) {
                    event.preventDefault()
                    this.shadowRoot?.querySelector<HTMLButtonElement>('.address-result')?.focus()
                  }
                  if (event.key === 'Escape') this.renderSuggestions([])
                }}>
            </label>
            <p class="address-hint" id="address-hint">Voeg een gemeente of postcode toe om gerichter te zoeken.</p>`
          : html`<md-outlined-text-field
          @input=${(e) => this._change(e)}
          .type=${this.type}
          .label=${displayLabel}
          .value=${this.value}>
          <custom-icon
                slot="leading-icon"
                icon="info"></custom-icon></md-outlined-text-field>`}

        ${this.type === 'place' && this.suggestions.length ? html`<div class="address-results" role="group" aria-label="Adresvoorstellen">
          ${this.suggestions.map(({ placePrediction }, index) => html`<button class="address-result" type="button" @click=${() => void this.select(index)}>
            <custom-icon icon="location_on"></custom-icon><span>
              <strong>${String(placePrediction.mainText || placePrediction.text || '')}</strong>
              ${placePrediction.secondaryText ? html`<small>${String(placePrediction.secondaryText)}</small>` : ''}
            </span>
          </button>`)}
        </div>` : ''}

        ${this.type === 'place' && this.currentLocation
          ? html`<div class="place-actions">
              <button
                class="current-location"
                type="button"
                ?disabled=${this.locating}
                @click=${() => this.useCurrentLocation()}>
                <custom-icon icon="my_location"></custom-icon>
                ${this.locating ? 'Locatie bepalen…' : 'Gebruik mijn locatie'}
              </button>
            </div>`
          : ''}
        ${this.type === 'place' && this.placeMessage
          ? html`<p class="place-message" role="alert">${this.placeMessage}</p>`
          : ''}
        ${this.type === 'place' && this.gpsCandidate && !this.locating ? html`<div class="manual-address gps-preview">
          <p role="status"><strong>Klopt dit adres?</strong><br>${this.gpsCandidate.formattedAddress}</p>
          <div class="place-actions">
            <button type="button" class="current-location confirm-gps-address"
              @click=${() => { if (this.gpsCandidate) this.applyPlace(this.gpsCandidate) }}>Adres bevestigen</button>
            <button type="button" class="current-location cancel-gps-address"
              @click=${() => this.clearGpsChoice()}>Annuleren</button>
          </div>
        </div>` : ''}
        ${this.type === 'place' && this.gpsFallback && !this.gpsCandidate && !this.locating ? html`<div class="manual-address gps-preview">
          ${this.allowGpsOnly ? html`<div class="place-actions">
            <button type="button" class="current-location use-gps-point" @click=${() => {
              if (this.gpsFallback) this.applyPlace(makeGpsPoint(this.gpsFallback))
            }}>Gps-punt gebruiken als werflocatie</button>
          </div>` : ''}
          <label class="select-field">Adres bij je gps-locatie
            <input autocomplete="street-address" placeholder="Straat, huisnummer en gemeente" .value=${this.manualAddress}
              @input=${(event: Event) => { this.manualAddress = (event.target as HTMLInputElement).value }}>
          </label>
          <button type="button" class="current-location confirm-manual-address" ?disabled=${this.manualAddress.trim().length < 5}
            @click=${() => this.saveGpsAddress()}>Gebruik dit adres met gps</button>
        </div>` : ''}
        ${this.type === 'place' && this.place?.formattedAddress
          ? html`<p class="selected-place"><strong>Geselecteerd:</strong> ${this.place.formattedAddress}</p>`
          : ''}
      </div>
    `
  }
}
customElements.define('data-input', DataInput)

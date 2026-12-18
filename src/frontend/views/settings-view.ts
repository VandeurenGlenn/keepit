import { LiteElement, css, html, property } from '@vandeurenglenn/lite'
import '@vandeurenglenn/lite-elements/icon.js'
import type { AppSettings, User } from '../../types/index.js'
import { api } from '../api/client.js'
import { setCachedAppSettings } from '../helpers/place-settings.js'

type Preferences = NonNullable<User['preferences']>
const countries = [['', 'Automatisch via browser'], ['BE', 'België'], ['NL', 'Nederland'],
  ['LU', 'Luxemburg'], ['FR', 'Frankrijk'], ['DE', 'Duitsland']]

export class SettingsView extends LiteElement {
  @property({ type: Object }) accessor user: User | undefined
  @property({ type: String }) accessor appearance = 'system'
  @property({ type: Object }) accessor workspace: AppSettings | undefined
  @property({ type: String }) accessor country = ''
  @property({ type: Boolean }) accessor loadingWorkspace = false
  @property({ type: Boolean }) accessor savingWorkspace = false
  @property({ type: String }) accessor workspaceError = ''
  @property({ type: String }) accessor workspaceMessage = ''
  @property({ type: Boolean }) accessor savingPreference = false
  @property({ type: String }) accessor preferenceError = ''
  onPreferencesSaved?: (userId: string, preferences: Preferences) => void
  private workspaceRequest?: AbortController

  get admin() { return this.user?.roles?.includes('admin') === true }

  firstRender() { if (this.admin) void this.loadWorkspace() }
  disconnectedCallback() { this.workspaceRequest?.abort(); super.disconnectedCallback() }

  async loadWorkspace() {
    if (!this.admin || this.loadingWorkspace) return
    const request = this.workspaceRequest = new AbortController()
    this.loadingWorkspace = true
    this.workspaceError = ''
    try {
      const settings = await api.getAppSettings(request.signal)
      if (!request.signal.aborted) this.applyWorkspace(settings)
    } catch { if (!request.signal.aborted) this.workspaceError = 'Werkruimte-instellingen konden niet geladen worden.' }
    finally { this.loadingWorkspace = false }
  }

  private applyWorkspace(settings: AppSettings) {
    this.workspace = settings
    this.country = settings.addressCountry || ''
    setCachedAppSettings(settings)
  }

  async saveWorkspace() {
    if (!this.admin || !this.workspace || this.savingWorkspace) return
    this.savingWorkspace = true
    this.workspaceError = ''
    this.workspaceMessage = ''
    try {
      this.applyWorkspace(await api.updateAppSettings({ addressCountry: this.country || undefined }))
      this.workspaceMessage = 'Werkruimte-instellingen opgeslagen.'
    } catch (error) { this.workspaceError = error instanceof Error ? error.message : 'Opslaan is mislukt.' }
    finally { this.savingWorkspace = false }
  }

  async savePreference(key: keyof Preferences, enabled: boolean) {
    const userId = this.user?.id
    if (!userId || this.savingPreference) return
    this.savingPreference = true
    this.preferenceError = ''
    try {
      const saved = await api.updateUserPreferences({ [key]: enabled })
      this.onPreferencesSaved?.(userId, saved)
    } catch { this.preferenceError = 'Je voorkeur kon niet worden opgeslagen. Probeer opnieuw.' }
    finally { this.savingPreference = false; this.requestRender() }
  }

  preference(key: keyof Preferences, label: string, description: string, defaultEnabled = true) {
    const value = this.user?.preferences?.[key] ?? defaultEnabled
    return html`<label class="setting-row"><span><strong>${label}</strong><small>${description}</small></span>
      <input type="checkbox" role="switch" .checked=${value} ?disabled=${!this.user || this.savingPreference}
        @change=${(event: Event) => {
          const input = event.target as HTMLInputElement
          const enabled = input.checked
          input.checked = value
          void this.savePreference(key, enabled)
        }}></label>`
  }

  static styles = [css`
    :host { display:grid; align-content:start; width:100%; max-width:760px; min-width:0; gap:16px; padding:22px; box-sizing:border-box; }
    h1,h2,p { margin:0; }
    h1 { font-size:1.75rem; }
    h2 { font-size:1.05rem; }
    .heading { display:flex; align-items:center; gap:12px; }
    .heading custom-icon { width:42px; height:42px; display:grid; place-items:center; flex:none; border-radius:11px; background:var(--app-accent-soft); color:var(--app-accent-label); --custom-icon-color:currentColor; }
    p,small { color:var(--md-sys-color-on-surface-variant); font-size:.84rem; line-height:1.45; }
    .panel { display:grid; gap:12px; min-width:0; border:1px solid var(--app-border); border-radius:var(--app-radius-panel); background:var(--app-panel); padding:16px; }
    .setting-row { display:flex; align-items:center; justify-content:space-between; gap:14px; min-height:44px; padding:6px 0; }
    .setting-row + .setting-row { border-top:1px solid var(--app-border); }
    .setting-row strong,.setting-row small { display:block; }
    .setting-row strong { margin-bottom:3px; }
    input[type=checkbox] { width:22px; height:22px; margin:0; flex:none; accent-color:var(--app-accent); }
    select,button { min-height:44px; max-width:100%; box-sizing:border-box; border:1px solid var(--app-border); border-radius:var(--app-radius-control); padding:0 10px; background:var(--app-panel-strong); color:inherit; font:inherit; }
    button { width:fit-content; cursor:pointer; }
    button:disabled { opacity:.55; cursor:default; }
    .primary { background:var(--app-accent); color:var(--md-sys-color-on-primary); }
    .sign-out { display:inline-flex; align-items:center; gap:8px; }
    .sign-out custom-icon { --custom-icon-size:18px; --custom-icon-color:currentColor; }
    .account-actions { display:flex; flex-wrap:wrap; gap:8px; }
    .account-email { overflow-wrap:anywhere; }
    .workspace-fields { display:flex; flex-wrap:wrap; align-items:end; gap:10px; }
    .workspace-fields label { display:grid; gap:5px; }
    [role=alert] { color:var(--md-sys-color-error); }
    @media(max-width:600px) { :host { padding:12px; gap:12px; } .panel { padding:13px; } select { font-size:16px; } }
  `]

  render() {
    const availableCountries = countries.some(([code]) => code === this.country) ? countries : [...countries, [this.country, this.country]]
    const options = [['system', 'Systeem'], ['light', 'Licht'], ['dark', 'Donker']]
    return html`<header class="heading"><custom-icon icon="settings"></custom-icon>
      <div><h1>Instellingen</h1><p>Beheer je voorkeuren en de instellingen van Keepit.</p></div></header>
      ${this.admin ? html`<section class="panel" aria-labelledby="workspace-title">
        <div><h2 id="workspace-title">Werkruimte</h2><p>Deze instelling geldt voor iedereen.</p></div>
        ${this.workspace ? html`<p>Automatisch gebruikt het land uit de browser bij het zoeken van adressen.</p>
          <div class="workspace-fields"><label>Standaardland voor adressen
            <select ?disabled=${this.savingWorkspace} @change=${(event: Event) => {
              this.country = (event.target as HTMLSelectElement).value
              this.workspaceMessage = ''
            }}>${availableCountries.map(([code, name]) => html`<option value=${code} ?selected=${code === this.country}>${name}</option>`)}</select>
          </label><button type="button" class="primary" ?disabled=${this.savingWorkspace || this.country === (this.workspace.addressCountry || '')}
            @click=${() => void this.saveWorkspace()}>${this.savingWorkspace ? 'Opslaan…' : 'Opslaan'}</button></div>`
          : this.loadingWorkspace ? html`<p role="status">Instellingen laden…</p>`
          : html`<button type="button" @click=${() => void this.loadWorkspace()}>Opnieuw proberen</button>`}
        ${this.workspaceError ? html`<p role="alert">${this.workspaceError}</p>` : ''}
        ${this.workspaceMessage ? html`<p role="status">${this.workspaceMessage}</p>` : ''}
      </section>` : ''}
      <section class="panel" aria-labelledby="appearance-title"><h2 id="appearance-title">Weergave</h2>
        <label class="setting-row"><span><strong>Thema</strong><small>Geldt alleen op dit toestel.</small></span>
          <select @change=${(event: Event) => this.dispatchEvent(new CustomEvent('keepit-appearance', {
            detail: (event.target as HTMLSelectElement).value, bubbles: true, composed: true
          }))}>${options.map(([value, name]) => html`<option value=${value} ?selected=${value === this.appearance}>${name}</option>`)}</select>
        </label>
      </section>
      <section class="panel" aria-labelledby="notifications-title"><h2 id="notifications-title">Meldingen en locatie</h2>
        ${this.preference('planningNotifications', 'Planningsmeldingen', 'Ontvang een melding als je planning wijzigt. Zet dit aan om ook e-mail te kunnen ontvangen.')}
        ${this.preference('planningEmailNotifications', 'Planning via e-mail', 'Ontvang planningsmeldingen ook in je mailbox.')}
        ${this.preference('locationSuggestionNotifications', 'Start- en stopsuggesties', 'Locatiesuggesties starten of stoppen je werk nooit automatisch.')}
        ${this.preference('continuousTimelineLocation', 'Doorlopende locatietijdlijn', 'Optioneel: detecteer betekenisvolle stops terwijl Keepit actief is. Dit staat los van je handmatige start en stop.', false)}
        ${this.preferenceError ? html`<p role="alert">${this.preferenceError}</p>` : ''}
      </section>
      <section class="panel" aria-labelledby="account-title"><h2 id="account-title">Account</h2>
        ${this.user?.email ? html`<p class="account-email">Ingelogd als <strong>${this.user.email}</strong></p>` : ''}
        <p>Offline uren blijven op dit toestel bewaard bij het account dat ze heeft ingevoerd.</p>
        <div class="account-actions">
          <button type="button" @click=${() => this.dispatchEvent(new CustomEvent('keepit-switch-account', { bubbles: true, composed: true }))}>
            Van gebruiker wisselen
          </button>
          <button type="button" class="sign-out" @click=${() => this.dispatchEvent(new CustomEvent('keepit-sign-out', { bubbles: true, composed: true }))}>
            <custom-icon icon="logout"></custom-icon>Uitloggen
          </button>
        </div>
      </section>`
  }
}

customElements.define('settings-view', SettingsView)

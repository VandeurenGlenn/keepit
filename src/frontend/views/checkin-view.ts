import { LiteElement, html, css, property, query } from '@vandeurenglenn/lite'
import './../elements/view/header.js'
import '@material/web/fab/fab.js'
import '@vandeurenglenn/lite-elements/icon.js'
import '@vandeurenglenn/flex-elements/row.js'
import { ChipField } from '../elements/chip/field.js'
import './../elements/chip/field.js'
import { JobsMixin } from '../mixins/jobs.js'
import type { Jobs } from '../../types/index.js'
import { api } from '../api/client.js'
import '../animations/success.js'
import '../animations/error.js'
import { captureWorkLocation } from '../helpers/work-location.js'
import { enqueueOfflineAction, flushOfflineActions, getOfflineActions, isNetworkFailure } from '../helpers/offline-actions.js'
import styles from './styles/checkin-view.css' with { type: 'css' }
import sessionStyles from './styles/shared/work-session-form.css' with { type: 'css' }

export class CheckinView extends JobsMixin(LiteElement) {
  @property({ type: Object, consumes: true }) accessor user
  @property({ type: Boolean }) accessor success = false
  @property({ type: String }) accessor error
  @property({ type: Array }) accessor steps
  @property({ type: String }) accessor currentJob
  @property({ type: Boolean }) accessor submitting = false
  @property({ type: Boolean }) accessor queued = false

  date = new Intl.DateTimeFormat('sv-SE').format(new Date())

  time = new Date().toLocaleTimeString('nl-BE', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })

  @query('input[type="date"]') accessor dateInput: HTMLInputElement
  @query('input[type="time"]') accessor timeInput: HTMLInputElement
  @query('select') accessor select: HTMLSelectElement

  static styles = [styles, sessionStyles]

  async _addCheckin() {
    const user = this.user
    if (!user?.id || this.submitting || this.success) return
    const job = this.select.value
    if (!this.select.reportValidity()) return
    const manualTime = this.dateInput.closest('details')?.open
    const timestamp = manualTime ? new Date(`${this.dateInput.value}T${this.timeInput.value}`).getTime() : Date.now()
    if (!Number.isFinite(timestamp)) { this.error = 'Kies een geldige datum en tijd.'; return }
    const requestId = crypto.randomUUID()
    this.error = ''
    this.submitting = true
    try {
      const location = await captureWorkLocation()
      if (this.user?.id !== user.id) return
      const queue = () => {
        enqueueOfflineAction({ type: 'checkin', job, timestamp, location }, requestId)
        this.queued = true
      }
      let savedId: string | undefined
      if (!navigator.onLine || getOfflineActions().length) {
        queue()
      } else {
        try {
          const saved = await api.checkIn(job, timestamp, location, {
            source: 'manual',
            clientRequestId: requestId
          })
          savedId = saved.id
        } catch (error) {
          if (this.user?.id !== user.id || !isNetworkFailure(error)) throw error
          queue()
        }
      }
      if (this.user?.id !== user.id) return
      this.user.currentJob = job
      this.user.currentPrestationId = savedId || `pending:${requestId}`
      this.success = true
      if (this.queued) void flushOfflineActions()
      setTimeout(() => {
        if (this.isConnected) window.location.hash = '#!/home'
      }, this.queued ? 1500 : 1200)
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Check-in mislukt'
    } finally {
      this.submitting = false
    }
  }

  render() {
    if (this.success) {
      return html` <success-animation
        message=${this.queued
          ? 'Offline bewaard · synchroniseert zodra internet terug is'
          : 'Je werkdag is gestart'}></success-animation>`
    }
    if (this.user?.currentJob) {
      return html`
        <error-animation
          message="Er loopt al werk op een job. Stop die job voor je een andere start."
          .action=${{ label: 'Stop actieve job', href: '#!/checkout' }}></error-animation>
      `
    }
    const requested = new URLSearchParams(location.hash.split('?')[1]).get('job')
    const jobs = Object.entries((this.jobs || {}) as Jobs).filter(([, job]) => job.status !== 'completed' && !job.archivedAt)
    const preselected = jobs.some(([id]) => id === requested) ? requested : ''
    return html`
      <view-header
        title="Start werk"
        description="Bevestig op welke job je begint."
        icon="arrow_downward"></view-header>

      <form class="form-panel" aria-busy=${this.submitting} @submit=${(event: Event) => { event.preventDefault(); void this._addCheckin() }}>
        <p class="form-description">Zonder aanpassing registreert Keepit het moment waarop je bevestigt.</p>

        <details class="session-time-options">
          <summary>Tijd aanpassen</summary>
          <div class="session-time">
            <label class="field">Datum<input type="date" value=${this.date}></label>
            <label class="field">Starttijd<input type="time" value=${this.time}></label>
          </div>
        </details>

        <label class="field"
          >Job<select required>
            <option value="" disabled ?selected=${!preselected}>Kies een job</option>
            ${jobs.map(([id, job]) => html`<option value=${id} ?selected=${id === preselected}>${job.name}</option>`)}
          </select></label
        >

        ${jobs.length ? '' : html`<p class="form-description">Er zijn geen actieve jobs om op in te checken.</p>`}
        ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ''}
        <div class="session-actions">
        <a href="#!/home">Terug</a>
        <button type="submit"
          class="primary"
          ?disabled=${this.submitting || !jobs.length}>
          ${this.submitting ? 'Bezig met starten…' : 'Start werk'}
        </button>
        </div>
      </form>
    `
  }
}

customElements.define('checkin-view', CheckinView)

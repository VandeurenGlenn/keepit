/**
 * sid provided by login provider (Google)
 */
export type userId = string

export type jobId = string

export type prestationId = string

export type invoiceId = string

export type quoteId = string

export type WorkLocation = {
  latitude: number
  longitude: number
  accuracy?: number
  speed?: number
  capturedAt: EpochTimeStamp
}

export type TimelinePlace = {
  id?: string
  name: string
  formattedAddress?: string
  primaryType?: string
}

export type TimelinePlaceCacheEntry = {
  location: WorkLocation
  placeId?: string
  place?: TimelinePlace
  resolvedAt?: EpochTimeStamp
  lastUsedAt: EpochTimeStamp
}

export type TimelinePlaceCache = {
  [uuid: string]: TimelinePlaceCacheEntry
}

export type TimelineLocationEvent = {
  id: string
  type: 'departure' | 'arrival' | 'return'
  occurredAt: EpochTimeStamp
  location: WorkLocation
  jobId?: jobId
  place?: TimelinePlace
}

export type Prestation = {
  id?: prestationId
  description?: string
  checkin: EpochTimeStamp
  serverCheckin: EpochTimeStamp
  checkout?: EpochTimeStamp
  serverCheckout?: EpochTimeStamp
  // duration in milliseconds (computed on checkout)
  duration?: number
  jobId?: jobId
  checkinLocation?: WorkLocation
  checkoutLocation?: WorkLocation
  checkinPlace?: TimelinePlace
  checkoutPlace?: TimelinePlace
  checkinLocationVerification?: LocationVerification
  checkoutLocationVerification?: LocationVerification
  invoicedAt?: EpochTimeStamp
  invoiceId?: invoiceId
  /** How this work session was created. Location timeline events never create work sessions. */
  source?: 'manual' | 'offline-sync' | 'admin' | 'legacy'
  clientRequestId?: string
  checkoutClientRequestId?: string
  corrections?: WorkTimeCorrection[]
  adminEntry?: {
    actorId: userId
    createdAt: string
    reason: string
  }
}

export type WorkTimeCorrection = {
  id: string
  actorId: userId
  correctedAt: string
  reason: string
  before: { checkin: EpochTimeStamp; checkout?: EpochTimeStamp }
  after: { checkin: EpochTimeStamp; checkout?: EpochTimeStamp }
}

export interface InvoiceHourLine {
  userId: userId
  prestationIds: prestationId[]
  totalDuration: number
}

export type InvoiceHourSelection = {
  userId: string
  id: string
  checkin: number
  checkout: number
  duration: number
}

export type Place = {
  id: string // Google place ID, or a Keepit ID for locations saved from GPS
  displayName: string
  formattedAddress: string
  location?: {
    latitude: number
    longitude: number
  }
}

export type AppSettings = {
  addressCountry?: string
}

export type LocationVerification = {
  status: 'on-site' | 'off-site' | 'unavailable'
  distanceMeters?: number
  thresholdMeters: number
}

export interface BaseInput {
  name: string
  createdAt: string
  updatedAt: string
  description?: string
}

export interface Job extends BaseInput {
  place: Place
  customerId?: string
  images?: string[]
  hours?: {
    [userId: string]: string[]
  }
  materials?: MaterialLine[]
  materialDiscountPercent?: number
  // Optional notes attached to the job
  notes?: JobNote[]
  status?: 'active' | 'completed'
  archivedAt?: string
}

export type JobNote = {
  id: string
  text: string
  createdAt: string
  author?: string
  authorName?: string
}

export type JobCompletionCheck = {
  ready: boolean
  issues: Array<{ kind: 'open-hours' | 'uninvoiced-hours' | 'billing-review' | 'materials' | 'notes' | 'images' | 'planning'; message: string; blocking: boolean }>
}

export type JobBillingReview = {
  hours: { registeredMs: number; invoicedMs: number; remainingMs: number; openCount: number }
  materials: { remainingCount: number; remainingNet: number }
  warnings: Array<{ invoiceId: string; name: string; createdAt: string; durationMs: number }>
}

export type WorkReport = {
  from: string
  to: string
  rows: Array<{ userId: userId; jobId: jobId; prestationId: prestationId; checkin: number; checkout?: number; duration: number; sessionDuration?: number; unusual: boolean; future: boolean }>
}

export interface Company extends BaseInput {
  logo: string
  place: Place
  relationshipType?: 'customer' | 'supplier'
}

export interface User extends BaseInput {
  id?: userId
  email: string
  googleEmail?: string
  picture: string
  place?: Place
  phone: string
  roles?: string[]
  currentJob?: jobId
  currentPrestationId?: prestationId
  preferences?: {
    continuousTimelineLocation?: boolean
    planningNotifications?: boolean
    planningEmailNotifications?: boolean
    locationSuggestionNotifications?: boolean
  }
  invited?: boolean
}

export type PlanningEntry = {
  id: string
  jobId: jobId
  userIds: userId[]
  start: string
  end: string
  notes?: string
  createdAt: string
  updatedAt: string
  createdBy: userId
}

export type PlanningEntries = {
  [planningId: string]: PlanningEntry & {
    pendingNotification?: { id: string; dueAt: number; previous?: PlanningEntry }
  }
}

export type AppNotification = {
  id: string
  userId: userId
  type: 'planning-created' | 'planning-updated' | 'planning-cancelled'
  title: string
  message: string
  url: string
  createdAt: string
  readAt?: string
}

export type AppNotifications = {
  [userId: userId]: AppNotification[]
}

export interface Invoice extends BaseInput {
  invoiceImages: string[]
  company: string
  job: string
  user: string
  notes?: string
  year?: number
  materials?: MaterialLine[]
  hours?: InvoiceHourLine[]
  quoteId?: quoteId
  hourlyRate?: number
  laborAmount?: number
  discountAmount?: number
  jobMaterialDiscountPercent?: number
  jobMaterialDiscountAmount?: number
  vatRate?: number
  kind?: 'standard' | 'interim' | 'final'
  status?: 'draft' | 'finalized'
  billingCustomer?: { name: string; address?: string }
}

export type QuoteStatus = 'draft' | 'sent' | 'approved' | 'rejected'
export type QuoteLaborPricing = { hours: number; hourlyRate: number }

export interface Quote extends BaseInput {
  id: quoteId
  jobId: jobId
  status: QuoteStatus
  materials: MaterialLine[]
  notes?: string
  validUntil?: string
  createdBy: userId
  laborAmount?: number
  laborPricing?: QuoteLaborPricing | null
  discountAmount?: number
  vatRate?: number
  convertedInvoiceId?: invoiceId
}

export interface MaterialLine {
  name: string
  quantity: number
  /** On-site placement of the entire job material row, independent of invoicing. */
  placed?: boolean
  /** Partial on-site placement; omitted when none or the whole line is placed. */
  placedQuantity?: number
  unit?: string
  unitPrice?: number
  kind?: 'material' | 'small-materials'
  smallMaterialAmount?: number
  articleNumber?: string
  productNumber?: string
  packagingQuantity?: number
  description?: string
  image?: string
  technicalData?: Record<string, string>
  manufacturerData?: Record<string, string>
  dataSources?: ProductDataSource[]
  imageCandidates?: ProductImageCandidate[]
  enrichedAt?: string
}

export interface ProductDataSource {
  provider: string
  pageUrl: string
  productNumber: string
  fetchedAt: string
}

export interface ProductImageCandidate {
  url: string
  sourceUrl: string
  provider: string
  rightsStatus: 'licensed' | 'permission-required' | 'unknown'
  licenseUrl?: string
  checkedAt: string
}

export interface MediaAsset {
  id: string
  filename: string
  originalName: string
  year: number
  url: string
  mimeType: string
  size: number
  collection: string
  folder?: string
  slot?: string
  group?: string
  order?: number
  alt?: string
  active: boolean
  createdAt: string
  updatedAt: string
}

export type orderId = string

export interface ShopProduct {
  id: string // Generated from material name + source
  name: string
  price: number
  quantity?: number
  unit?: string
  source: 'desco' | 'alelek' // Which catalog it comes from
  articleNumber?: string
  productNumber?: string
  packagingQuantity?: number
  description?: string
  image?: string
  technicalData?: Record<string, string>
  manufacturerData?: Record<string, string>
  dataSources?: ProductDataSource[]
  imageCandidates?: ProductImageCandidate[]
  sku?: string
}

export interface ShopOrderItem {
  productId: string
  name: string
  quantity: number
  unitPrice: number
  subtotal: number
}

export interface ShopOrder extends BaseInput {
  id: string
  userId: userId
  items: ShopOrderItem[]
  total: number
  status: 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled'
  shippingAddress?: string
  notes?: string
}

export type ShopOrders = {
  [orderId: string]: ShopOrder
}

export type BannedUser = {
  id: userId
  reason: string
  createdAt: string
}

export type Jobs = {
  [uuid: string]: Job
}

export type Companies = {
  [uuid: string]: Company
}

export type Users = {
  [userId: userId]: User
}

export type Invoices = {
  [invoiceId: string]: Invoice
}

export type Quotes = {
  [quoteId: string]: Quote
}

export type BackupReason = 'automatic' | 'manual' | 'pre-restore'

export interface BackupSummary {
  id: string
  createdAt: string
  reason: BackupReason
  sizeBytes: number
  includesAttachments: boolean
}

export interface KeepitBackup {
  format: 'keepit-backup'
  version: 1
  createdAt: string
  reason: BackupReason
  datasets: Record<string, Record<string, unknown>>
}

export type MediaAssets = {
  [mediaId: string]: MediaAsset
}

export type BannedUsers = {
  [uuid: userId]: BannedUser
}

export type Hours = {
  [uuid: userId]: {
    [uuid: string]: Prestation
  }
}

export type TimelineLocationEvents = {
  [uuid: userId]: TimelineLocationEvent[]
}

export type TimelineTrackingStates = {
  [uuid: userId]: {
    lastPosition?: WorkLocation
    lastPlaceLocation?: WorkLocation
    anchor?: {
      location: WorkLocation
      arrivedAt: EpochTimeStamp
      jobId?: jobId
      place?: TimelinePlace
    }
    candidate?: {
      location: WorkLocation
      startedAt: EpochTimeStamp
    }
    outsideSamples?: number
    departedJobId?: jobId
    activeJobId?: jobId
    activeJobStartedAt?: EpochTimeStamp
    activeJobLocation?: WorkLocation
    nearbyJobId?: jobId
    nearbyJobSamples?: number
    suggestedCheckinJobId?: jobId
    suggestedCheckinAt?: EpochTimeStamp
    largeTripOriginCapturedAt?: EpochTimeStamp
  }
}
export type Invites = {
  [uuid: string]: {
    email: string
    roles: string[]
    createdAt: number
    invited: boolean
  }
}

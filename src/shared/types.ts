export type Locale = 'ar' | 'fr' | 'en'

export const LOCALES: Locale[] = ['ar', 'fr', 'en']

export type RoleKey = 'admin' | 'producer' | 'business' | 'driver' | 'customer'
export const ROLE_KEYS: RoleKey[] = ['admin', 'producer', 'business', 'driver', 'customer']

export type AccountStatus = 'active' | 'disabled'
export type VerificationStatus = 'pending' | 'approved' | 'rejected'
export type ProfileKind = 'producer' | 'business' | 'driver'
export const PROFILE_KINDS: ProfileKind[] = ['producer', 'business', 'driver']

export type User = {
  id: string
  name: string
  email: string | null
  phone: string | null
  locale: Locale
  status: AccountStatus
  roles: RoleKey[]
  createdAt: number
}

export type AdminUser = User & {
  freebuffSub: string | null
}

export type SessionInfo = {
  user: User | null
  freebuffId: string | null
}

export type PublicConfig = {
  appName: string
  feePercent: number
  locales: Locale[]
}

export type ProfileBase = {
  userId: string
  phone: string
  wilaya: string
  city: string
  status: VerificationStatus
  rejectionReason: string | null
  reviewedAt: number | null
  updatedAt: number
}

export type ProducerProfile = ProfileBase & {
  businessName: string
  description: string
}

export type BusinessProfile = ProfileBase & {
  businessName: string
  businessType: string
  contactName: string
}

export type DriverProfile = ProfileBase & {
  fullName: string
  vehicleType: string
  vehiclePlate: string
}

export type AnyProfile =
  | ({ kind: 'producer'; profile: ProducerProfile } & { userName?: string; userEmail?: string | null })
  | ({ kind: 'business'; profile: BusinessProfile } & { userName?: string; userEmail?: string | null })
  | ({ kind: 'driver'; profile: DriverProfile } & { userName?: string; userEmail?: string | null })

export type ProfilesResponse = {
  producer: ProducerProfile | null
  business: BusinessProfile | null
  driver: DriverProfile | null
}

export type Category = {
  id: string
  slug: string
  nameAr: string
  nameFr: string
  nameEn: string
  sortOrder: number
  isActive: boolean
  createdAt: number
  updatedAt: number
}

export type AuditLogEntry = {
  id: string
  actorUserId: string | null
  actorLabel: string | null
  action: string
  entityType: string
  entityId: string | null
  metadata: Record<string, unknown> | null
  createdAt: number
}

export type AdminSettings = {
  platformFeePercent: number
}

// ---------- Phase 2: Marketplace ----------

export type ProductType = 'ready_to_eat' | 'ingredient'
export type ProductStatus = 'pending' | 'approved' | 'rejected' | 'paused'

export type Product = {
  id: string
  producerUserId: string
  producerName?: string
  producerWilaya?: string
  producerCity?: string
  categoryId: string
  categorySlug?: string
  categoryNameAr?: string
  categoryNameFr?: string
  categoryNameEn?: string
  productType: ProductType
  nameAr: string
  nameFr: string
  nameEn: string
  descriptionAr: string
  descriptionFr: string
  descriptionEn: string
  producerPrice: number
  platformFee: number
  customerPrice: number
  feePercent: number
  unit: string
  minQty: number
  maxCapacityPerDay: number
  prepTimeMinutes: number
  storageNotes: string
  shelfLifeNotes: string
  imageUrl: string | null
  isAvailable: boolean
  status: ProductStatus
  rejectionReason: string | null
  reviewedAt: number | null
  createdAt: number
  updatedAt: number
}

export type PublicProducer = {
  userId: string
  businessName: string
  description: string
  wilaya: string
  city: string
  productCount?: number
  avgRating?: number | null
  reviewCount?: number
}

export type OrderStatus =
  | 'pending_confirmation'
  | 'accepted'
  | 'rejected'
  | 'preparing'
  | 'ready_for_pickup'
  | 'collected'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'failed_delivery'

export const ORDER_STATUSES: OrderStatus[] = [
  'pending_confirmation',
  'accepted',
  'rejected',
  'preparing',
  'ready_for_pickup',
  'collected',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'failed_delivery',
]

export type OrderType = 'individual' | 'business' | 'recurring'

export type OrderItem = {
  id: string
  orderId: string
  fulfillmentId: string
  productId: string
  producerUserId: string
  productNameAr: string
  productNameFr: string
  productNameEn: string
  productType: ProductType
  quantity: number
  unit: string
  unitProducerPrice: number
  feePercent: number
  unitPlatformFee: number
  unitCustomerPrice: number
  lineProducerTotal: number
  lineFeeTotal: number
  lineCustomerTotal: number
}

export type OrderFulfillment = {
  id: string
  orderId: string
  orderNumber?: string
  producerUserId: string
  producerName?: string
  producerCity?: string
  producerWilaya?: string
  producerPhone?: string
  status: OrderStatus
  rejectionReason: string | null
  subtotalProducer: number
  subtotalFee: number
  subtotalCustomer: number
  prepTimeMinutes: number
  readyAt: number | null
  acceptedAt: number | null
  deliveredAt: number | null
  deliveryAddress?: string
  deliveryWilaya?: string
  deliveryCity?: string
  deliveryPhone?: string
  scheduledDate?: string | null
  items: OrderItem[]
  createdAt: number
  updatedAt: number
}

export type Order = {
  id: string
  orderNumber: string
  customerUserId: string
  customerName?: string
  orderType: OrderType
  zoneId: string | null
  deliveryAddress: string
  deliveryWilaya: string
  deliveryCity: string
  deliveryPhone: string
  deliveryNotes: string
  scheduledDate: string | null
  subtotalProducer: number
  subtotalFee: number
  subtotalCustomer: number
  deliveryFee: number
  totalAmount: number
  feePercent: number
  driverPayout: number
  platformRevenue: number
  agreementId: string | null
  status: OrderStatus
  fulfillments: OrderFulfillment[]
  deliveryStatus?: DeliveryStatus | null
  deliveryDriverName?: string | null
  createdAt: number
  updatedAt: number
}

// ---------- Phase 3: Business supply ----------

export type QuotationStatus = 'requested' | 'quoted' | 'accepted' | 'rejected' | 'expired'

export type Quotation = {
  id: string
  businessUserId: string
  businessName?: string
  producerUserId: string
  producerName?: string
  productId: string
  productNameAr?: string
  productNameFr?: string
  productNameEn?: string
  quantity: number
  requestedNotes: string
  quotedUnitProducerPrice: number | null
  quotedFeePercent: number | null
  quotedUnitCustomerPrice: number | null
  producerNotes: string
  status: QuotationStatus
  createdAt: number
  updatedAt: number
}

export type DeliveryFrequency = 'daily' | 'twice_weekly' | 'weekly' | 'biweekly' | 'monthly'
export const DELIVERY_FREQUENCIES: DeliveryFrequency[] = [
  'daily',
  'twice_weekly',
  'weekly',
  'biweekly',
  'monthly',
]

export type AgreementStatus =
  | 'requested'
  | 'negotiating'
  | 'pending_approval'
  | 'active'
  | 'paused'
  | 'cancelled'
  | 'expired'

export type AgreementItemSpec = {
  productId: string
  productNameEn?: string
  productNameFr?: string
  productNameAr?: string
  unit?: string
  quantity: number
  unitProducerPrice: number
  feePercent: number
  unitPlatformFee: number
  unitCustomerPrice: number
}

export type AgreementVersion = {
  id: string
  agreementId: string
  version: number
  items: AgreementItemSpec[]
  deliveryFrequency: DeliveryFrequency
  scheduleNotes: string
  packagingSpecs: string
  qualitySpecs: string
  conditions: string
  startDate: string
  endDate: string
  status: 'proposed' | 'approved' | 'superseded' | 'rejected'
  proposedBy: string
  approvedByBusinessAt: number | null
  approvedByProducerAt: number | null
  createdAt: number
}

export type Agreement = {
  id: string
  agreementNumber: string
  businessUserId: string
  businessName?: string
  producerUserId: string
  producerName?: string
  status: AgreementStatus
  deliveryFrequency: DeliveryFrequency
  scheduleNotes: string
  packagingSpecs: string
  qualitySpecs: string
  conditions: string
  startDate: string
  endDate: string
  currentVersion: number
  nextDueDate: string | null
  deliveryAddress: string
  deliveryWilaya: string
  deliveryCity: string
  deliveryPhone: string
  zoneId: string | null
  businessApprovedAt: number | null
  producerApprovedAt: number | null
  versions: AgreementVersion[]
  createdAt: number
  updatedAt: number
}

export type AgreementSubstitution = {
  id: string
  agreementId: string
  agreementNumber?: string
  orderId: string | null
  originalProducerId: string
  originalProducerName?: string
  proposedProducerId: string
  proposedProducerName?: string
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  proposedBy: string
  decidedAt: number | null
  createdAt: number
}

// ---------- Phase 4: Delivery ----------

export type DeliveryZone = {
  id: string
  nameAr: string
  nameFr: string
  nameEn: string
  wilaya: string
  baseFee: number
  feePerPickupStop: number
  driverPayoutBase: number
  driverPayoutPerStop: number
  isActive: boolean
  createdAt: number
  updatedAt: number
}

export type DeliveryStatus =
  | 'pending_assignment'
  | 'assigned'
  | 'pickup_in_progress'
  | 'collected'
  | 'out_for_delivery'
  | 'delivered'
  | 'failed'
  | 'delayed'

export type DeliveryStop = {
  id: string
  deliveryId: string
  fulfillmentId: string
  producerUserId: string
  producerName?: string
  stopOrder: number
  pickupLocation: string
  pickupPhone: string
  status: 'pending' | 'collected' | 'failed'
  notes: string
  collectedAt: number | null
  items?: OrderItem[]
}

export type DeliveryTask = {
  id: string
  orderId: string
  orderNumber?: string
  customerName?: string
  driverUserId: string | null
  driverName?: string | null
  zoneId: string | null
  zoneNameEn?: string
  zoneNameFr?: string
  zoneNameAr?: string
  status: DeliveryStatus
  scheduledPickupAt: string | null
  deliveryAddress: string
  deliveryPhone: string
  deliveryNotes: string
  deliveryFee: number
  driverPayout: number
  pickupStopsCount: number
  proofNote: string | null
  proofPhotoUrl: string | null
  issueNote: string | null
  customerConfirmedAt: number | null
  assignedAt: number | null
  deliveredAt: number | null
  stops: DeliveryStop[]
  createdAt: number
  updatedAt: number
}

// ---------- Phase 5: Reviews, notifications, disputes, reports ----------

export type Review = {
  id: string
  orderId: string
  productId: string | null
  producerUserId: string
  producerName?: string
  customerUserId: string
  customerName?: string
  rating: number
  comment: string
  createdAt: number
}

export type NotificationItem = {
  id: string
  userId: string
  titleAr: string
  titleFr: string
  titleEn: string
  bodyAr: string
  bodyFr: string
  bodyEn: string
  link: string | null
  isRead: boolean
  createdAt: number
}

export type DisputeStatus = 'open' | 'in_review' | 'resolved' | 'closed'

export type Dispute = {
  id: string
  orderId: string | null
  orderNumber?: string | null
  openedByUserId: string
  openedByName?: string
  againstUserId: string | null
  againstName?: string | null
  subject: string
  description: string
  status: DisputeStatus
  resolutionNote: string | null
  resolvedAt: number | null
  createdAt: number
  updatedAt: number
}

export type AdminOverviewStats = {
  totalUsers: number
  approvedProducers: number
  approvedBusinesses: number
  approvedDrivers: number
  pendingVerifications: number
  pendingProducts: number
  totalOrders: number
  activeAgreements: number
  pendingDeliveries: number
  openDisputes: number
  grossProductSales: number
  totalProducerPayouts: number
  totalDeliveryFees: number
  totalDriverPayouts: number
  totalPlatformFeeRevenue: number
  totalPlatformRevenue: number
}

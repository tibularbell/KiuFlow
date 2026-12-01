export type BookingStatus = 'pending' | 'confirmed' | 'in_service' | 'completed' | 'cancelled';

export type CustomerTier = 'standard' | 'vip' | 'corporate';

export type LineEventType =
  | 'booking_created'
  | 'booking_confirmed'
  | 'booking_near_queue'
  | 'booking_in_service'
  | 'booking_completed'
  | 'booking_cancelled'
  | 'daily_summary'
  | 'test_ping';

export interface LineProfile {
  lineUserId: string;
  lineDisplayName: string;
  linePictureUrl?: string;
  lineProfileToken?: string;
}

export interface ServiceItem {
  id: string;
  name: string;
  category: string;
  durationMin: number;
  price: number;
  description: string;
  imageUrl: string;
  active: boolean;
  dailyCapacityPerSlot: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SlotAvailability {
  id: string;
  serviceId: string;
  date: string;
  timeSlot: string;
  bookedCount: number;
  capacity: number;
  updatedAt?: unknown;
}

export interface BookingRecord {
  id: string;
  queueCode: string;
  userId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  lineUserId: string;
  serviceId: string;
  serviceName: string;
  servicePrice: number;
  durationMin: number;
  bookingDate: string;
  timeSlot: string;
  status: BookingStatus;
  notes: string;
  lineNotified: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerRecord {
  id: string;
  ownerUid: string;
  fullName: string;
  phone: string;
  email: string;
  lineUserId: string;
  tier: CustomerTier;
  totalVisits: number;
  totalSpent: number;
  lastVisitDate: string;
  notes: string;
  consentPdpa: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LineNotificationLog {
  id: string;
  bookingId: string;
  queueCode: string;
  recipientType: 'admin' | 'customer';
  eventType: LineEventType;
  messagePreview: string;
  deliveryStatus: 'sent' | 'preview_only' | 'failed';
  createdByUid: string;
  createdAt?: unknown;
}

export interface NotificationSettings {
  notifyOnNewBooking: boolean;
  notifyOnConfirmed: boolean;
  notifyOnCancelled: boolean;
  notifyDailySummary: boolean;
  dailySummaryTime: string;
  includePriceInAlert: boolean;
  updatedByUid: string;
  updatedAt?: unknown;
}

export interface SecurityAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetResource: string;
  status: 'success' | 'blocked';
  detail: string;
  createdAt?: unknown;
}

export interface AdminUserRecord {
  uid: string;
  email: string;
  role: 'admin' | 'staff';
  grantedBy: string;
  createdAt?: unknown;
}

export interface DailyAnalyticsRecord {
  date: string;
  totalBookings: number;
  completedCount: number;
  cancelledCount: number;
  revenue: number;
  uniqueCustomers: number;
  peakHour: string;
  updatedAt?: unknown;
}

export interface ServerLineStatus {
  channelConfigured: boolean;
  adminRecipientConfigured: boolean;
  webhookSecretConfigured: boolean;
  lineLoginConfigured: boolean;
  callbackUrl: string;
}

// Validation constants synchronized with firebase-blueprint.json & firestore.rules
export const VALIDATION_LIMITS = {
  NAME_MAX: 120,
  PHONE_REGEX: /^[0-9+\-\s()]{8,24}$/,
  LINE_UID_MAX: 100,
  NOTES_MAX: 400,
  CUSTOMER_NOTES_MAX: 500,
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
} as const;

export const TIME_SLOTS = [
  '09:00',
  '10:00',
  '11:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
] as const;

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  pending: 'รอยืนยันคิว',
  confirmed: 'ยืนยันแล้ว',
  in_service: 'กำลังให้บริการ',
  completed: 'เสร็จสิ้น',
  cancelled: 'ยกเลิกแล้ว',
};

export const CUSTOMER_TIER_LABELS: Record<CustomerTier, string> = {
  standard: 'Standard',
  vip: 'VIP',
  corporate: 'Corporate',
};

export const BOOTSTRAP_ADMIN_EMAIL = 'tibularbell@gmail.com';

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  AdminUserRecord,
  BookingRecord,
  BookingStatus,
  CustomerRecord,
  CustomerTier,
  DailyAnalyticsRecord,
  LineEventType,
  LineNotificationLog,
  NotificationSettings,
  ServiceItem,
  TIME_SLOTS,
  VALIDATION_LIMITS,
} from '../types';

export const DEFAULT_SERVICES: Omit<ServiceItem, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'svc_wellness',
    name: 'ปรึกษาสุขภาพและวางแผนโภชนาการเฉพาะบุคคล',
    category: 'สุขภาพองค์รวม',
    durationMin: 60,
    price: 1800,
    description: 'ตรวจประเมินสมดุลร่างกาย วิเคราะห์ผลสุขภาพ และวางแผนการดูแลรายบุคคลโดยผู้เชี่ยวชาญ',
    imageUrl: '/src/assets/images/service_wellness_consult_1796116410980.jpg',
    active: true,
    dailyCapacityPerSlot: 3,
  },
  {
    id: 'svc_physio',
    name: 'กายภาพบำบัดและฟื้นฟูกล้ามเนื้อเชิงลึก',
    category: 'กายภาพบำบัด',
    durationMin: 60,
    price: 2200,
    description: 'ฟื้นฟูอาการปวดคอ บ่า ไหล่ ออฟฟิศซินโดรม และปรับสมดุลโครงสร้างร่างกายด้วยเทคนิคเฉพาะทาง',
    imageUrl: '/src/assets/images/service_physio_therapy_1796116411215.jpg',
    active: true,
    dailyCapacityPerSlot: 2,
  },
  {
    id: 'svc_skincare',
    name: 'ทรีตเมนต์ฟื้นฟูผิวหน้าและวิตามินบำรุงล้ำลึก',
    category: 'ความงามและผิวพรรณ',
    durationMin: 45,
    price: 2500,
    description: 'ทำความสะอาดผิวอย่างอ่อนโยนพร้อมผลักสารสกัดบำรุงผิวระดับพรีเมียมเพื่อความชุ่มชื้นกระจ่างใส',
    imageUrl: '/src/assets/images/service_skin_care_1796116411258.jpg',
    active: true,
    dailyCapacityPerSlot: 2,
  },
  {
    id: 'svc_dental',
    name: 'ตรวจสุขภาพช่องปากและขูดหินปูนระบบดิจิทัล',
    category: 'ทันตกรรม',
    durationMin: 45,
    price: 1500,
    description: 'ตรวจเช็กฟันและเหงือกอย่างละเอียด พร้อมทำความสะอาดช่องปากด้วยเครื่องมือมาตรฐานสากล',
    imageUrl: '/src/assets/images/service_dental_care_1796116411089.jpg',
    active: true,
    dailyCapacityPerSlot: 2,
  },
];

export const DEFAULT_NOTIFICATION_SETTINGS: Omit<NotificationSettings, 'updatedByUid' | 'updatedAt'> = {
  notifyOnNewBooking: true,
  notifyOnConfirmed: true,
  notifyOnCancelled: true,
  notifyDailySummary: true,
  dailySummaryTime: '18:30',
  includePriceInAlert: true,
};

export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildSlotDocId(date: string, serviceId: string, timeSlot: string): string {
  return `${date}_${serviceId}_${timeSlot.replace(':', '')}`;
}

function makeQueueCode(dateStr: string): string {
  const compact = dateStr.replace(/-/g, '').slice(2);
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `Q-${compact}-${rand}`;
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).substring(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export async function recordSecurityAudit(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  targetResource: string;
  status: 'success' | 'blocked';
  detail: string;
}): Promise<void> {
  const id = makeSafeId('aud');
  try {
    await setDoc(doc(db, 'security_audit_logs', id), {
      actorUid: clampString(params.actorUid, 128),
      actorEmail: clampString(params.actorEmail, 160),
      action: clampString(params.action, 80),
      targetResource: clampString(params.targetResource, 160),
      status: params.status,
      detail: clampString(params.detail, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}

export async function dispatchLineNotificationApi(params: {
  bookingId: string;
  queueCode: string;
  eventType: LineEventType;
  serviceName: string;
  bookingDate: string;
  timeSlot: string;
  customerName: string;
  customerLineUserId?: string;
  servicePrice?: number;
  includePrice?: boolean;
}): Promise<{ deliveryStatus: 'sent' | 'preview_only' | 'failed'; messagePreview: string; configured: boolean }> {
  const user = auth.currentUser;
  if (!user) {
    return {
      deliveryStatus: 'preview_only',
      messagePreview: `[${params.queueCode}] ${params.serviceName}`,
      configured: false,
    };
  }

  let deliveryStatus: 'sent' | 'preview_only' | 'failed' = 'preview_only';
  let configured = false;
  let messagePreview = `แจ้งเตือนคิว ${params.queueCode}: ${params.serviceName} (${params.bookingDate} ${params.timeSlot})`;

  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/line/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        eventType: params.eventType,
        queueCode: params.queueCode,
        serviceName: params.serviceName,
        bookingDate: params.bookingDate,
        timeSlot: params.timeSlot,
        customerName: params.customerName,
        customerLineUserId: params.customerLineUserId || '',
        servicePrice: params.servicePrice || 0,
        includePrice: params.includePrice ?? true,
      }),
    });

    if (res.ok) {
      const json = (await res.json()) as {
        deliveryStatus: 'sent' | 'preview_only' | 'failed';
        messagePreview: string;
        configured: boolean;
      };
      deliveryStatus = json.deliveryStatus;
      configured = json.configured;
      messagePreview = json.messagePreview || messagePreview;
    } else {
      deliveryStatus = 'failed';
    }
  } catch {
    deliveryStatus = 'failed';
  }

  // Persist immutable LINE notification log in Firestore
  const logId = makeSafeId('line');
  try {
    await setDoc(doc(db, 'line_notifications', logId), {
      bookingId: clampString(params.bookingId, 128),
      queueCode: clampString(params.queueCode, 24),
      recipientType: params.customerLineUserId ? 'customer' : 'admin',
      eventType: params.eventType,
      messagePreview: clampString(messagePreview, 1000),
      deliveryStatus,
      createdByUid: user.uid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `line_notifications/${logId}`);
  }

  return { deliveryStatus, messagePreview, configured };
}

export async function createBookingTransaction(params: {
  service: ServiceItem;
  bookingDate: string;
  timeSlot: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  lineUserId: string;
  notes: string;
  consentPdpa: boolean;
}): Promise<{
  bookingId: string;
  queueCode: string;
  lineStatus: 'sent' | 'preview_only' | 'failed';
  linePreview: string;
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('กรุณาเข้าสู่ระบบด้วย Google ก่อนยืนยันการจองคิว');
  }
  if (!params.consentPdpa) {
    throw new Error('กรุณายอมรับเงื่อนไขการคุ้มครองข้อมูลส่วนบุคคล (PDPA)');
  }
  if (!VALIDATION_LIMITS.PHONE_REGEX.test(params.customerPhone.trim())) {
    throw new Error('รูปแบบเบอร์โทรศัพท์ไม่ถูกต้อง (กรุณากรอกตัวเลข 8-24 หลัก)');
  }

  const bookingId = makeSafeId('bk');
  const queueCode = makeQueueCode(params.bookingDate);
  const slotId = buildSlotDocId(params.bookingDate, params.service.id, params.timeSlot);
  const cleanName = clampString(params.customerName, VALIDATION_LIMITS.NAME_MAX);
  const cleanPhone = clampString(params.customerPhone, 24);
  const cleanEmail = clampString(params.customerEmail || user.email || '', 160);
  const cleanLineId = clampString(params.lineUserId, VALIDATION_LIMITS.LINE_UID_MAX);
  const cleanNotes = clampString(params.notes, VALIDATION_LIMITS.NOTES_MAX);

  try {
    await runTransaction(db, async (tx) => {
      const slotRef = doc(db, 'slot_availability', slotId);
      const customerRef = doc(db, 'customers', user.uid);
      const bookingRef = doc(db, 'bookings', bookingId);

      const [slotSnap, customerSnap] = await Promise.all([
        tx.get(slotRef),
        tx.get(customerRef),
      ]);

      const capacity = params.service.dailyCapacityPerSlot;
      if (!slotSnap.exists()) {
        tx.set(slotRef, {
          serviceId: params.service.id,
          date: params.bookingDate,
          timeSlot: params.timeSlot,
          bookedCount: 1,
          capacity,
          updatedAt: serverTimestamp(),
        });
      } else {
        const slotData = slotSnap.data();
        const currentCount = Number(slotData.bookedCount || 0);
        const slotCap = Number(slotData.capacity || capacity);
        if (currentCount >= slotCap) {
          throw new Error('ช่วงเวลาที่เลือกเต็มแล้ว กรุณาเลือกช่วงเวลาอื่น');
        }
        tx.update(slotRef, {
          bookedCount: currentCount + 1,
          updatedAt: serverTimestamp(),
        });
      }

      if (!customerSnap.exists()) {
        tx.set(customerRef, {
          ownerUid: user.uid,
          fullName: cleanName,
          phone: cleanPhone,
          email: cleanEmail,
          lineUserId: cleanLineId,
          tier: 'standard',
          totalVisits: 0,
          totalSpent: 0,
          lastVisitDate: '',
          notes: '',
          consentPdpa: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(customerRef, {
          fullName: cleanName,
          phone: cleanPhone,
          lineUserId: cleanLineId,
          consentPdpa: true,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(bookingRef, {
        queueCode,
        userId: user.uid,
        customerId: user.uid,
        customerName: cleanName,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        lineUserId: cleanLineId,
        serviceId: params.service.id,
        serviceName: clampString(params.service.name, 120),
        servicePrice: params.service.price,
        durationMin: params.service.durationMin,
        bookingDate: params.bookingDate,
        timeSlot: params.timeSlot,
        status: 'pending',
        notes: cleanNotes,
        lineNotified: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('ช่วงเวลาที่เลือกเต็มแล้ว')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `bookings/${bookingId}`);
  }

  const lineResult = await dispatchLineNotificationApi({
    bookingId,
    queueCode,
    eventType: 'booking_created',
    serviceName: params.service.name,
    bookingDate: params.bookingDate,
    timeSlot: params.timeSlot,
    customerName: cleanName,
    customerLineUserId: cleanLineId,
    servicePrice: params.service.price,
    includePrice: true,
  });

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: cleanEmail,
    action: 'BOOKING_CREATED',
    targetResource: `bookings/${bookingId}`,
    status: 'success',
    detail: `จองคิว ${queueCode} บริการ ${params.service.name} (${params.bookingDate} ${params.timeSlot})`,
  });

  return {
    bookingId,
    queueCode,
    lineStatus: lineResult.deliveryStatus,
    linePreview: lineResult.messagePreview,
  };
}

export async function cancelOwnBooking(booking: BookingRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('กรุณาเข้าสู่ระบบ');

  const slotId = buildSlotDocId(booking.bookingDate, booking.serviceId, booking.timeSlot);
  try {
    await runTransaction(db, async (tx) => {
      const bookingRef = doc(db, 'bookings', booking.id);
      const slotRef = doc(db, 'slot_availability', slotId);
      const slotSnap = await tx.get(slotRef);

      tx.update(bookingRef, {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });

      if (slotSnap.exists()) {
        const count = Number(slotSnap.data().bookedCount || 0);
        if (count > 0) {
          tx.update(slotRef, {
            bookedCount: count - 1,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `bookings/${booking.id}`);
  }

  await dispatchLineNotificationApi({
    bookingId: booking.id,
    queueCode: booking.queueCode,
    eventType: 'booking_cancelled',
    serviceName: booking.serviceName,
    bookingDate: booking.bookingDate,
    timeSlot: booking.timeSlot,
    customerName: booking.customerName,
    customerLineUserId: booking.lineUserId,
    servicePrice: booking.servicePrice,
    includePrice: false,
  });

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || booking.customerEmail,
    action: 'BOOKING_CANCELLED_BY_CUSTOMER',
    targetResource: `bookings/${booking.id}`,
    status: 'success',
    detail: `ลูกค้ายกเลิกคิว ${booking.queueCode}`,
  });
}

export async function adminUpdateBookingStatus(
  booking: BookingRecord,
  newStatus: BookingStatus,
  includePriceInAlert = true
): Promise<{ lineStatus: 'sent' | 'preview_only' | 'failed' }> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');

  const slotId = buildSlotDocId(booking.bookingDate, booking.serviceId, booking.timeSlot);
  const wasActive = booking.status !== 'cancelled';
  const becomingCancelled = newStatus === 'cancelled' && wasActive;
  const becomingCompleted = newStatus === 'completed' && booking.status !== 'completed';

  try {
    await runTransaction(db, async (tx) => {
      const bookingRef = doc(db, 'bookings', booking.id);
      const slotRef = doc(db, 'slot_availability', slotId);
      const customerRef = doc(db, 'customers', booking.customerId);

      const [slotSnap, customerSnap] = await Promise.all([
        becomingCancelled ? tx.get(slotRef) : Promise.resolve(null),
        becomingCompleted ? tx.get(customerRef) : Promise.resolve(null),
      ]);

      tx.update(bookingRef, {
        status: newStatus,
        lineNotified: true,
        updatedAt: serverTimestamp(),
      });

      if (becomingCancelled && slotSnap && slotSnap.exists()) {
        const count = Number(slotSnap.data().bookedCount || 0);
        if (count > 0) {
          tx.update(slotRef, {
            bookedCount: count - 1,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (becomingCompleted && customerSnap && customerSnap.exists()) {
        const cData = customerSnap.data();
        const prevVisits = Number(cData.totalVisits || 0);
        const prevSpent = Number(cData.totalSpent || 0);
        const nextVisits = prevVisits + 1;
        const nextSpent = prevSpent + booking.servicePrice;
        const nextTier: CustomerTier =
          cData.tier === 'corporate' ? 'corporate' : nextSpent >= 10000 || nextVisits >= 5 ? 'vip' : 'standard';

        tx.update(customerRef, {
          totalVisits: nextVisits,
          totalSpent: nextSpent,
          lastVisitDate: booking.bookingDate,
          tier: nextTier,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `bookings/${booking.id}`);
  }

  const eventMap: Record<BookingStatus, LineEventType> = {
    pending: 'booking_created',
    confirmed: 'booking_confirmed',
    in_service: 'booking_in_service',
    completed: 'booking_completed',
    cancelled: 'booking_cancelled',
  };

  const lineRes = await dispatchLineNotificationApi({
    bookingId: booking.id,
    queueCode: booking.queueCode,
    eventType: eventMap[newStatus],
    serviceName: booking.serviceName,
    bookingDate: booking.bookingDate,
    timeSlot: booking.timeSlot,
    customerName: booking.customerName,
    customerLineUserId: booking.lineUserId,
    servicePrice: booking.servicePrice,
    includePrice: includePriceInAlert,
  });

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || 'admin',
    action: 'BOOKING_STATUS_UPDATED',
    targetResource: `bookings/${booking.id}`,
    status: 'success',
    detail: `เปลี่ยนสถานะคิว ${booking.queueCode} เป็น ${newStatus}`,
  });

  return { lineStatus: lineRes.deliveryStatus };
}

export async function sendNearQueueLineAlert(
  booking: BookingRecord,
  includePriceInAlert = true
): Promise<{ lineStatus: 'sent' | 'preview_only' | 'failed'; messagePreview: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');

  const lineRes = await dispatchLineNotificationApi({
    bookingId: booking.id,
    queueCode: booking.queueCode,
    eventType: 'booking_near_queue',
    serviceName: booking.serviceName,
    bookingDate: booking.bookingDate,
    timeSlot: booking.timeSlot,
    customerName: booking.customerName,
    customerLineUserId: booking.lineUserId,
    servicePrice: booking.servicePrice,
    includePrice: includePriceInAlert,
  });

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || 'admin',
    action: 'LINE_NEAR_QUEUE_ALERT',
    targetResource: `bookings/${booking.id}`,
    status: 'success',
    detail: `ส่งแจ้งเตือนใกล้ถึงคิว ${booking.queueCode} (${lineRes.deliveryStatus})`,
  });

  return { lineStatus: lineRes.deliveryStatus, messagePreview: lineRes.messagePreview };
}

export async function linkLineProfileToCustomer(lineUserId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !lineUserId) return;

  const customerRef = doc(db, 'customers', user.uid);
  try {
    const snap = await getDoc(customerRef);
    if (snap.exists()) {
      await updateDoc(customerRef, {
        lineUserId: clampString(lineUserId, VALIDATION_LIMITS.LINE_UID_MAX),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Could not auto-link LINE User ID to existing customer doc:', err);
  }
}

export async function adminSaveCustomer(params: {
  id?: string;
  fullName: string;
  phone: string;
  email: string;
  lineUserId: string;
  tier: CustomerTier;
  notes: string;
  consentPdpa: boolean;
  existing?: CustomerRecord;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');
  if (!VALIDATION_LIMITS.PHONE_REGEX.test(params.phone.trim())) {
    throw new Error('รูปแบบเบอร์โทรศัพท์ไม่ถูกต้อง');
  }

  const customerId = params.id || makeSafeId('cust');
  const ref = doc(db, 'customers', customerId);

  try {
    if (params.existing) {
      await updateDoc(ref, {
        fullName: clampString(params.fullName, VALIDATION_LIMITS.NAME_MAX),
        phone: clampString(params.phone, 24),
        email: clampString(params.email, 160),
        lineUserId: clampString(params.lineUserId, VALIDATION_LIMITS.LINE_UID_MAX),
        tier: params.tier,
        notes: clampString(params.notes, VALIDATION_LIMITS.CUSTOMER_NOTES_MAX),
        consentPdpa: params.consentPdpa,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerUid: user.uid,
        fullName: clampString(params.fullName, VALIDATION_LIMITS.NAME_MAX),
        phone: clampString(params.phone, 24),
        email: clampString(params.email, 160),
        lineUserId: clampString(params.lineUserId, VALIDATION_LIMITS.LINE_UID_MAX),
        tier: params.tier,
        totalVisits: 0,
        totalSpent: 0,
        lastVisitDate: '',
        notes: clampString(params.notes, VALIDATION_LIMITS.CUSTOMER_NOTES_MAX),
        consentPdpa: params.consentPdpa,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, params.existing ? OperationType.UPDATE : OperationType.CREATE, `customers/${customerId}`);
  }

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || 'admin',
    action: params.existing ? 'CUSTOMER_UPDATED' : 'CUSTOMER_CREATED',
    targetResource: `customers/${customerId}`,
    status: 'success',
    detail: `${params.existing ? 'แก้ไขข้อมูลลูกค้า' : 'เพิ่มลูกค้าใหม่'}: ${clampString(params.fullName, 60)}`,
  });
}

export async function adminSaveNotificationSettings(settings: Omit<NotificationSettings, 'updatedByUid' | 'updatedAt'>): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');

  const ref = doc(db, 'notification_settings', 'default');
  try {
    await setDoc(ref, {
      ...settings,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'notification_settings/default');
  }

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || 'admin',
    action: 'NOTIFICATION_SETTINGS_UPDATED',
    targetResource: 'notification_settings/default',
    status: 'success',
    detail: 'อัปเดตการตั้งค่าแจ้งเตือน LINE Workflow',
  });
}

export async function adminAddStaffRole(uid: string, email: string, role: 'admin' | 'staff'): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');
  const cleanUid = uid.trim();
  if (!VALIDATION_LIMITS.ID_REGEX.test(cleanUid)) {
    throw new Error('UID ต้องประกอบด้วยตัวอักษรภาษาอังกฤษ ตัวเลข _ หรือ - เท่านั้น');
  }
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      email: clampString(email, 160),
      role,
      grantedBy: user.email || user.uid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `admins/${cleanUid}`);
  }

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || 'admin',
    action: 'STAFF_ROLE_GRANTED',
    targetResource: `admins/${cleanUid}`,
    status: 'success',
    detail: `กำหนดสิทธิ์ ${role} ให้ ${email}`,
  });
}

export async function adminRemoveStaffRole(target: AdminUserRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');
  try {
    await deleteDoc(doc(db, 'admins', target.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `admins/${target.uid}`);
  }

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || 'admin',
    action: 'STAFF_ROLE_REVOKED',
    targetResource: `admins/${target.uid}`,
    status: 'success',
    detail: `ถอดถอนสิทธิ์ของ ${target.email}`,
  });
}

export async function adminSaveService(service: Omit<ServiceItem, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');
  const ref = doc(db, 'services', service.id);
  try {
    if (isNew) {
      await setDoc(ref, {
        name: clampString(service.name, 120),
        category: clampString(service.category, 60),
        durationMin: service.durationMin,
        price: service.price,
        description: clampString(service.description, 500),
        imageUrl: clampString(service.imageUrl, 300),
        active: service.active,
        dailyCapacityPerSlot: service.dailyCapacityPerSlot,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: clampString(service.name, 120),
        category: clampString(service.category, 60),
        durationMin: service.durationMin,
        price: service.price,
        description: clampString(service.description, 500),
        imageUrl: clampString(service.imageUrl, 300),
        active: service.active,
        dailyCapacityPerSlot: service.dailyCapacityPerSlot,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `services/${service.id}`);
  }
}

export async function ensureInitialServicesForAdmin(): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const snap = await getDocs(query(collection(db, 'services'), limit(1)));
    if (snap.empty) {
      for (const svc of DEFAULT_SERVICES) {
        await setDoc(doc(db, 'services', svc.id), {
          name: svc.name,
          category: svc.category,
          durationMin: svc.durationMin,
          price: svc.price,
          description: svc.description,
          imageUrl: svc.imageUrl,
          active: svc.active,
          dailyCapacityPerSlot: svc.dailyCapacityPerSlot,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    const settingsSnap = await getDoc(doc(db, 'notification_settings', 'default'));
    if (!settingsSnap.exists()) {
      await setDoc(doc(db, 'notification_settings', 'default'), {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Initial admin bootstrap check:', err);
  }
}

export async function seedSampleOperationsData(): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('ต้องเข้าสู่ระบบผู้ดูแล');

  await ensureInitialServicesForAdmin();

  const today = new Date();
  const todayStr = formatLocalDate(today);

  // 1. Seed 30 days of historical daily_analytics
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const dateKey = formatLocalDate(d);
    const dayOfWeek = d.getDay();
    const weekendBoost = dayOfWeek === 0 || dayOfWeek === 6 ? 5 : 0;
    const baseBookings = 12 + ((29 - i) % 6) + weekendBoost;
    const cancelledCount = i % 4 === 0 ? 2 : 1;
    const completedCount = i === 0 ? Math.max(4, baseBookings - 6) : baseBookings - cancelledCount;
    const avgTicket = 1950;
    const revenue = completedCount * avgTicket;
    const peakHour = dayOfWeek === 6 ? '11:00' : i % 2 === 0 ? '14:00' : '10:00';

    await setDoc(doc(db, 'daily_analytics', dateKey), {
      date: dateKey,
      totalBookings: baseBookings,
      completedCount,
      cancelledCount,
      revenue,
      uniqueCustomers: Math.max(8, baseBookings - 2),
      peakHour,
      updatedAt: serverTimestamp(),
    });
  }

  // 2. Seed sample customers
  const sampleCustomers = [
    {
      id: 'cust_demo_01',
      fullName: 'คุณณัฐธิดา วงศ์สุวรรณ',
      phone: '089-412-8834',
      email: 'natthida.w@example.com',
      lineUserId: '',
      tier: 'vip' as CustomerTier,
      totalVisits: 8,
      totalSpent: 16400,
      lastVisitDate: todayStr,
      notes: 'แพ้น้ำหอมกลิ่นแรง ชอบช่วงเช้า 10:00 น.',
    },
    {
      id: 'cust_demo_02',
      fullName: 'คุณธนกร พิพัฒน์กุล',
      phone: '081-775-2041',
      email: 'thanakorn.p@example.com',
      lineUserId: '',
      tier: 'corporate' as CustomerTier,
      totalVisits: 5,
      totalSpent: 11000,
      lastVisitDate: todayStr,
      notes: 'แพ็กเกจสวัสดิการองค์กร (TechCorp TH)',
    },
    {
      id: 'cust_demo_03',
      fullName: 'คุณพิมลพรรณ ศรีประเสริฐ',
      phone: '092-308-5519',
      email: 'pimonpan.s@example.com',
      lineUserId: '',
      tier: 'standard' as CustomerTier,
      totalVisits: 2,
      totalSpent: 4300,
      lastVisitDate: todayStr,
      notes: 'สนใจโปรแกรมกายภาพบำบัดต่อเนื่อง',
    },
    {
      id: 'cust_demo_04',
      fullName: 'คุณกิตติพงศ์ เจริญชัย',
      phone: '086-990-1123',
      email: 'kittipong.c@example.com',
      lineUserId: '',
      tier: 'vip' as CustomerTier,
      totalVisits: 6,
      totalSpent: 13200,
      lastVisitDate: todayStr,
      notes: 'นัดตรวจสุขภาพช่องปากทุก 6 เดือน',
    },
  ];

  for (const c of sampleCustomers) {
    await setDoc(doc(db, 'customers', c.id), {
      ownerUid: user.uid,
      fullName: c.fullName,
      phone: c.phone,
      email: c.email,
      lineUserId: c.lineUserId,
      tier: c.tier,
      totalVisits: c.totalVisits,
      totalSpent: c.totalSpent,
      lastVisitDate: c.lastVisitDate,
      notes: c.notes,
      consentPdpa: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Seed today's sample queue bookings across statuses
  const sampleBookings: Array<{
    id: string;
    queueCode: string;
    customer: (typeof sampleCustomers)[number];
    service: (typeof DEFAULT_SERVICES)[number];
    timeSlot: (typeof TIME_SLOTS)[number];
    status: BookingStatus;
    notes: string;
  }> = [
    {
      id: `bk_seed_${todayStr.replace(/-/g, '')}_01`,
      queueCode: `Q-${todayStr.replace(/-/g, '').slice(2)}-A101`,
      customer: sampleCustomers[0],
      service: DEFAULT_SERVICES[2],
      timeSlot: '09:00',
      status: 'completed',
      notes: 'รับบริการตรงเวลา เรียบร้อยดี',
    },
    {
      id: `bk_seed_${todayStr.replace(/-/g, '')}_02`,
      queueCode: `Q-${todayStr.replace(/-/g, '').slice(2)}-A102`,
      customer: sampleCustomers[1],
      service: DEFAULT_SERVICES[1],
      timeSlot: '10:00',
      status: 'in_service',
      notes: 'เน้นบริเวณบ่าและหลังส่วนบน',
    },
    {
      id: `bk_seed_${todayStr.replace(/-/g, '')}_03`,
      queueCode: `Q-${todayStr.replace(/-/g, '').slice(2)}-A103`,
      customer: sampleCustomers[2],
      service: DEFAULT_SERVICES[0],
      timeSlot: '13:00',
      status: 'confirmed',
      notes: 'นำผลตรวจเลือดล่าสุดมาด้วย',
    },
    {
      id: `bk_seed_${todayStr.replace(/-/g, '')}_04`,
      queueCode: `Q-${todayStr.replace(/-/g, '').slice(2)}-A104`,
      customer: sampleCustomers[3],
      service: DEFAULT_SERVICES[3],
      timeSlot: '14:00',
      status: 'pending',
      notes: 'รอยืนยันคิวผ่าน LINE',
    },
    {
      id: `bk_seed_${todayStr.replace(/-/g, '')}_05`,
      queueCode: `Q-${todayStr.replace(/-/g, '').slice(2)}-A105`,
      customer: sampleCustomers[0],
      service: DEFAULT_SERVICES[1],
      timeSlot: '16:00',
      status: 'confirmed',
      notes: 'รอบช่วงเย็น',
    },
  ];

  for (const b of sampleBookings) {
    await setDoc(doc(db, 'bookings', b.id), {
      queueCode: b.queueCode,
      userId: user.uid,
      customerId: b.customer.id,
      customerName: b.customer.fullName,
      customerPhone: b.customer.phone,
      customerEmail: b.customer.email,
      lineUserId: b.customer.lineUserId,
      serviceId: b.service.id,
      serviceName: b.service.name,
      servicePrice: b.service.price,
      durationMin: b.service.durationMin,
      bookingDate: todayStr,
      timeSlot: b.timeSlot,
      status: b.status,
      notes: b.notes,
      lineNotified: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const slotId = buildSlotDocId(todayStr, b.service.id, b.timeSlot);
    await setDoc(doc(db, 'slot_availability', slotId), {
      serviceId: b.service.id,
      date: todayStr,
      timeSlot: b.timeSlot,
      bookedCount: 1,
      capacity: b.service.dailyCapacityPerSlot,
      updatedAt: serverTimestamp(),
    });
  }

  await recordSecurityAudit({
    actorUid: user.uid,
    actorEmail: user.email || 'admin',
    action: 'ADMIN_SEED_ANALYTICS',
    targetResource: 'daily_analytics,customers,bookings',
    status: 'success',
    detail: 'สร้างข้อมูลตัวอย่างคิววันนี้และสถิติย้อนหลัง 30 วันเรียบร้อย',
  });
}

// Safe CSV export neutralizing Excel/Sheets formula injection
function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportCustomersCsv(customers: CustomerRecord[]): void {
  const headers = [
    'รหัสลูกค้า',
    'ชื่อ-นามสกุล',
    'เบอร์โทรศัพท์',
    'อีเมล',
    'LINE User ID',
    'ระดับสมาชิก',
    'จำนวนครั้งที่ใช้บริการ',
    'ยอดใช้จ่ายสะสม (บาท)',
    'ใช้บริการล่าสุด',
    'ยินยอม PDPA',
    'หมายเหตุ',
  ];

  const rows = customers.map((c) => [
    escapeCsvCell(c.id),
    escapeCsvCell(c.fullName),
    escapeCsvCell(c.phone),
    escapeCsvCell(c.email),
    escapeCsvCell(c.lineUserId || '-'),
    escapeCsvCell(c.tier.toUpperCase()),
    escapeCsvCell(c.totalVisits),
    escapeCsvCell(c.totalSpent),
    escapeCsvCell(c.lastVisitDate || '-'),
    escapeCsvCell(c.consentPdpa ? 'ยินยอม' : 'ไม่ยินยอม'),
    escapeCsvCell(c.notes || ''),
  ]);

  const csvContent = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `kiuflow-customers-${formatLocalDate(new Date())}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function fetchAllDailyAnalytics(): Promise<DailyAnalyticsRecord[]> {
  try {
    const q = query(collection(db, 'daily_analytics'), orderBy('date', 'asc'), limit(90));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as DailyAnalyticsRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'daily_analytics');
  }
}

export async function checkIsAdminUser(uid: string, email: string | null): Promise<boolean> {
  if (email?.toLowerCase() === 'tibularbell@gmail.com') return true;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function getStatusWhereCondition(uid: string) {
  return where('userId', '==', uid);
}

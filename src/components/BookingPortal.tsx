import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  Clock,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  createBookingTransaction,
  DEFAULT_SERVICES,
  formatLocalDate,
} from '../lib/firestoreService';
import {
  CustomerRecord,
  LineProfile,
  ServiceItem,
  SlotAvailability,
  TIME_SLOTS,
  VALIDATION_LIMITS,
} from '../types';

interface BookingPortalProps {
  user: User | null;
  services: ServiceItem[];
  catalogReadyInFirestore: boolean;
  slotMap: Record<string, SlotAvailability>;
  customerProfile: CustomerRecord | null;
  lineProfile: LineProfile | null;
  lineLoginError: string;
  lineCallbackHint: string;
  onConnectLineLogin: () => Promise<void>;
  onDisconnectLine: () => void;
  onRequireSignIn: () => Promise<void>;
  onBookingCreated: () => void;
}

export const BookingPortal: React.FC<BookingPortalProps> = ({
  user,
  services,
  catalogReadyInFirestore,
  slotMap,
  customerProfile,
  lineProfile,
  lineLoginError,
  lineCallbackHint,
  onConnectLineLogin,
  onDisconnectLine,
  onRequireSignIn,
  onBookingCreated,
}) => {
  const activeServices = useMemo(() => {
    const list = services.length > 0 ? services.filter((s) => s.active) : DEFAULT_SERVICES;
    return list;
  }, [services]);

  const categories = useMemo(() => {
    const set = new Set<string>(['ทั้งหมด']);
    activeServices.forEach((s) => set.add(s.category));
    return Array.from(set);
  }, [activeServices]);

  const [selectedCategory, setSelectedCategory] = useState<string>('ทั้งหมด');
  const [selectedServiceId, setSelectedServiceId] = useState<string>(activeServices[0]?.id || 'svc_wellness');
  const [selectedDate, setSelectedDate] = useState<string>(() => formatLocalDate(new Date()));
  const [selectedSlot, setSelectedSlot] = useState<string>('10:00');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [lineUserId, setLineUserId] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [consentPdpa, setConsentPdpa] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [ticket, setTicket] = useState<{
    queueCode: string;
    serviceName: string;
    date: string;
    timeSlot: string;
    lineStatus: 'sent' | 'preview_only' | 'failed';
    linePreview: string;
  } | null>(null);

  useEffect(() => {
    if (lineProfile) {
      setLineUserId(lineProfile.lineUserId);
      setCustomerName((prev) => prev || lineProfile.lineDisplayName);
    } else if (customerProfile) {
      setCustomerName((prev) => prev || customerProfile.fullName);
      setCustomerPhone((prev) => prev || customerProfile.phone);
      setLineUserId((prev) => prev || customerProfile.lineUserId);
    } else if (user?.displayName) {
      setCustomerName((prev) => prev || user.displayName || '');
    }
  }, [lineProfile, customerProfile, user]);

  useEffect(() => {
    if (activeServices.length > 0 && !activeServices.some((s) => s.id === selectedServiceId)) {
      setSelectedServiceId(activeServices[0].id);
    }
  }, [activeServices, selectedServiceId]);

  const filteredServices = useMemo(() => {
    if (selectedCategory === 'ทั้งหมด') return activeServices;
    return activeServices.filter((s) => s.category === selectedCategory);
  }, [activeServices, selectedCategory]);

  const selectedService = useMemo(
    () => activeServices.find((s) => s.id === selectedServiceId) || activeServices[0],
    [activeServices, selectedServiceId]
  );

  const quickDates = useMemo(() => {
    const labels = ['วันนี้', 'พรุ่งนี้', 'มะรืน'];
    const base = new Date();
    return labels.map((label, idx) => {
      const d = new Date(base);
      d.setDate(base.getDate() + idx);
      return { label, value: formatLocalDate(d) };
    });
  }, []);

  const getSlotRemaining = (timeSlot: string): { booked: number; capacity: number; remaining: number } => {
    if (!selectedService) return { booked: 0, capacity: 2, remaining: 2 };
    const slotKey = `${selectedDate}_${selectedService.id}_${timeSlot.replace(':', '')}`;
    const slotData = slotMap[slotKey];
    const capacity = slotData?.capacity || selectedService.dailyCapacityPerSlot;
    const booked = slotData?.bookedCount || 0;
    return { booked, capacity, remaining: Math.max(0, capacity - booked) };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!user) {
      try {
        await onRequireSignIn();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถเข้าสู่ระบบได้');
      }
      return;
    }

    if (!catalogReadyInFirestore) {
      setErrorMsg('ระบบกำลังเตรียมรายการบริการในฐานข้อมูล กรุณาให้ผู้ดูแลระบบเข้าสู่ระบบครั้งแรกเพื่อเปิดใช้งาน');
      return;
    }

    if (!selectedService) {
      setErrorMsg('กรุณาเลือกบริการที่ต้องการ');
      return;
    }

    if (!customerName.trim()) {
      setErrorMsg('กรุณากรอกชื่อ-นามสกุลผู้จอง');
      return;
    }

    if (!VALIDATION_LIMITS.PHONE_REGEX.test(customerPhone.trim())) {
      setErrorMsg('กรุณากรอกเบอร์โทรศัพท์ที่ถูกต้อง (8-24 ตัวอักษร เช่น 081-234-5678)');
      return;
    }

    const slotInfo = getSlotRemaining(selectedSlot);
    if (slotInfo.remaining <= 0) {
      setErrorMsg('ช่วงเวลาที่เลือกเต็มแล้ว กรุณาเลือกเวลาอื่น');
      return;
    }

    setSubmitting(true);
    try {
      const result = await createBookingTransaction({
        service: selectedService,
        bookingDate: selectedDate,
        timeSlot: selectedSlot,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: user.email || '',
        lineUserId: lineUserId.trim(),
        notes: notes.trim(),
        consentPdpa,
      });

      setTicket({
        queueCode: result.queueCode,
        serviceName: selectedService.name,
        date: selectedDate,
        timeSlot: selectedSlot,
        lineStatus: result.lineStatus,
        linePreview: result.linePreview,
      });
      setNotes('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการจองคิว');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Intro Hero Strip */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-slate-200">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-teal-700 tracking-wide">
            ระบบนัดหมายและบริหารคิวออนไลน์ · แจ้งเตือนผ่าน LINE อัตโนมัติ
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            เลือกบริการและช่วงเวลาที่ต้องการจองคิว
          </h1>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
            ตรวจสอบจำนวนคิวว่างแบบเรียลไทม์ รับบัตรคิวดิจิทัลทันทีหลังยืนยัน พร้อมระบบปกป้องข้อมูลส่วนบุคคลตามมาตรฐาน PDPA
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs text-slate-600 shrink-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" />
            <span>ยืนยันตัวตนปลอดภัย</span>
          </div>
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#06C755]" />
            <span>แจ้งเตือนผ่าน LINE ทันที</span>
          </div>
        </div>
      </section>

      {/* Main 2-Column Booking Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Service Catalog */}
        <div className="lg:col-span-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">
              01. เลือกประเภทบริการ
            </h2>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedCategory === cat
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {filteredServices.map((svc) => {
              const isSelected = selectedService?.id === svc.id;
              const imgFailed = imgErrors[svc.id];
              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => {
                    setSelectedServiceId(svc.id);
                    setTicket(null);
                  }}
                  className={`group text-left bg-white rounded-xl overflow-hidden border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
                    isSelected
                      ? 'border-teal-700 ring-2 ring-teal-700/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="relative aspect-[4/3] w-full bg-slate-100 overflow-hidden">
                    {!imgFailed ? (
                      <img
                        src={svc.imageUrl}
                        alt={svc.name}
                        referrerPolicy="no-referrer"
                        onError={() => setImgErrors((prev) => ({ ...prev, [svc.id]: true }))}
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-slate-100 to-teal-50 flex flex-col items-center justify-center p-4 text-center">
                        <Sparkles className="w-7 h-7 text-teal-700 mb-2" />
                        <span className="text-xs font-medium text-slate-600">{svc.category}</span>
                      </div>
                    )}
                    {isSelected && (
                      <div className="absolute top-3 right-3 w-7 h-7 rounded-md bg-teal-700 text-white flex items-center justify-center shadow-sm">
                        <Check className="w-4 h-4" />
                      </div>
                    )}
                  </div>

                  <div className="p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs text-slate-500 font-mono-num">
                      <span className="font-sans text-teal-700 font-medium">{svc.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{svc.durationMin} นาที</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-900">฿{svc.price.toLocaleString('th-TH')}</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 leading-snug">
                      {svc.name}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                      {svc.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Date, Time Slot & Booking Form */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
          {ticket ? (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                  <p className="text-xs font-medium text-teal-700">บันทึกการจองคิวสำเร็จ</p>
                  <h2 className="text-xl font-bold text-slate-900 mt-1">บัตรคิวดิจิทัลของคุณ</h2>
                </div>
                <span className="font-mono-num text-lg font-bold text-teal-800 bg-teal-50 px-3 py-1.5 rounded-lg border border-teal-200">
                  {ticket.queueCode}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-4 text-sm">
                <div className="col-span-2">
                  <dt className="text-xs text-slate-500">บริการที่จอง</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">{ticket.serviceName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">วันที่นัดหมาย</dt>
                  <dd className="font-mono-num font-medium text-slate-900 mt-0.5">{ticket.date}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">เวลา</dt>
                  <dd className="font-mono-num font-medium text-slate-900 mt-0.5">{ticket.timeSlot} น.</dd>
                </div>
              </dl>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-slate-700 flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-[#06C755]" />
                    สถานะแจ้งเตือน LINE
                  </span>
                  <span className={ticket.lineStatus === 'sent' ? 'text-emerald-700' : 'text-amber-700'}>
                    {ticket.lineStatus === 'sent'
                      ? 'ส่งข้อความเข้า LINE สำเร็จ'
                      : ticket.lineStatus === 'preview_only'
                      ? 'สร้างข้อความพรีวิวพร้อมส่งแล้ว'
                      : 'บันทึกประวัติการแจ้งเตือนแล้ว'}
                  </span>
                </div>
                <pre className="text-xs text-slate-600 whitespace-pre-wrap font-sans leading-relaxed">
                  {ticket.linePreview}
                </pre>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={onBookingCreated}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
                >
                  <span>ดูรายการคิวของฉัน</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setTicket(null)}
                  className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors"
                >
                  จองคิวเพิ่มเติม
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="pb-4 border-b border-slate-200">
                <h2 className="text-lg font-semibold text-slate-900">02. กำหนดวัน-เวลาและข้อมูลผู้จอง</h2>
                {selectedService && (
                  <p className="text-xs text-slate-600 mt-1">
                    บริการที่เลือก: <span className="font-semibold text-slate-900">{selectedService.name}</span> ·{' '}
                    <span className="font-mono-num">฿{selectedService.price.toLocaleString('th-TH')}</span>
                  </p>
                )}
              </div>

              {/* Date Picker */}
              <div className="space-y-2.5">
                <label className="block text-xs font-medium text-slate-700">วันที่ต้องการเข้ารับบริการ</label>
                <div className="grid grid-cols-3 gap-2">
                  {quickDates.map((d) => (
                    <button
                      key={d.value}
                      type="button"
                      onClick={() => setSelectedDate(d.value)}
                      className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        selectedDate === d.value
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={selectedDate}
                    min={formatLocalDate(new Date())}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    required
                  />
                </div>
              </div>

              {/* Time Slot Matrix */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700">เลือกช่วงเวลา (ตรวจสอบคิวว่างอัตโนมัติ)</label>
                  <span className="text-xs text-slate-500">เวลาทำการ 09:00–17:00</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-2">
                  {TIME_SLOTS.map((slot) => {
                    const { remaining, capacity } = getSlotRemaining(slot);
                    const isFull = remaining <= 0;
                    const isPicked = selectedSlot === slot;
                    return (
                      <button
                        key={slot}
                        type="button"
                        disabled={isFull}
                        onClick={() => setSelectedSlot(slot)}
                        className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                          isFull
                            ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                            : isPicked
                            ? 'bg-teal-50 border-teal-700 text-teal-900'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono-num text-xs font-semibold">{slot}</span>
                          <Clock className="w-3 h-3 opacity-60 shrink-0" />
                        </div>
                        <div className="text-[11px] font-mono-num mt-0.5 text-slate-500">
                          {isFull ? 'เต็มแล้ว' : `ว่าง ${remaining}/${capacity}`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* LINE Login Verification & Notification Linking */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-[#06C755] shrink-0" />
                      <span>ยืนยันตัวตนผ่าน LINE Login</span>
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      เชื่อมต่อบัญชี LINE เพื่อรับแจ้งเตือนจองสำเร็จและแจ้งเตือนเมื่อใกล้ถึงคิว
                    </p>
                  </div>

                  {lineProfile ? (
                    <button
                      type="button"
                      onClick={onDisconnectLine}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap shrink-0"
                    >
                      ยกเลิกเชื่อมต่อ
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onConnectLineLogin()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#06C755] rounded-lg hover:brightness-95 transition-all whitespace-nowrap shrink-0"
                    >
                      เชื่อมต่อ LINE
                    </button>
                  )}
                </div>

                {lineProfile && (
                  <div className="flex items-center gap-2.5 pt-2 border-t border-slate-200 text-xs">
                    {lineProfile.linePictureUrl ? (
                      <img
                        src={lineProfile.linePictureUrl}
                        alt={lineProfile.lineDisplayName}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
                      />
                    ) : null}
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{lineProfile.lineDisplayName}</p>
                      <p className="font-mono-num text-[11px] text-emerald-700 truncate">
                        ยืนยัน LINE ID: {lineProfile.lineUserId}
                      </p>
                    </div>
                  </div>
                )}

                {lineLoginError && (
                  <p className="text-[11px] text-rose-700">{lineLoginError}</p>
                )}
                {lineCallbackHint && (
                  <p className="text-[11px] text-amber-800 break-all">{lineCallbackHint}</p>
                )}
              </div>

              {/* Customer Inputs */}
              <div className="space-y-3.5 pt-1">
                <div>
                  <label htmlFor="bk-name" className="block text-xs font-medium text-slate-700 mb-1">
                    ชื่อ-นามสกุลผู้รับบริการ
                  </label>
                  <input
                    id="bk-name"
                    type="text"
                    maxLength={VALIDATION_LIMITS.NAME_MAX}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="เช่น คุณสมชาย ใจดี"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="bk-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      เบอร์โทรศัพท์ติดต่อ
                    </label>
                    <input
                      id="bk-phone"
                      type="tel"
                      maxLength={24}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="081-234-5678"
                      className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="bk-line" className="block text-xs font-medium text-slate-700 mb-1">
                      LINE User ID {lineProfile ? '(ยืนยันแล้ว)' : '(ถ้ามี)'}
                    </label>
                    <input
                      id="bk-line"
                      type="text"
                      readOnly={Boolean(lineProfile)}
                      maxLength={VALIDATION_LIMITS.LINE_UID_MAX}
                      value={lineUserId}
                      onChange={(e) => setLineUserId(e.target.value)}
                      placeholder="Uxxxxxxxxxxxxxxxx..."
                      className={`w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 ${
                        lineProfile ? 'bg-slate-100 text-slate-700' : ''
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="bk-notes" className="block text-xs font-medium text-slate-700 mb-1">
                    อาการเบื้องต้นหรือหมายเหตุเพิ่มเติม
                  </label>
                  <textarea
                    id="bk-notes"
                    rows={2}
                    maxLength={VALIDATION_LIMITS.NOTES_MAX}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="ระบุข้อมูลเพิ่มเติมสำหรับเจ้าหน้าที่ (ไม่บังคับ)"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 resize-none"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={consentPdpa}
                    onChange={(e) => setConsentPdpa(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                  />
                  <span>
                    ยินยอมให้จัดเก็บข้อมูลเพื่อการนัดหมายและส่งข้อความแจ้งเตือนคิวผ่านระบบ LINE ตามนโยบายคุ้มครองข้อมูลส่วนบุคคล (PDPA)
                  </span>
                </label>
              </div>

              {errorMsg && (
                <div role="alert" className="p-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[44px]"
              >
                {!user ? (
                  <>
                    <UserCheck className="w-4 h-4" />
                    <span>เข้าสู่ระบบด้วย Google เพื่อยืนยันจองคิว</span>
                  </>
                ) : submitting ? (
                  <span>กำลังบันทึกคิวและส่งแจ้งเตือน LINE...</span>
                ) : (
                  <>
                    <span>ยืนยันการจองคิวบริการ</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

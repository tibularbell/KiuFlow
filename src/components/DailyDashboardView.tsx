import React, { useMemo, useState } from 'react';
import {
  BellRing,
  Calendar,
  CheckCircle2,
  Database,
  Lock,
  LogIn,
  MessageSquare,
  Search,
  Send,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { User } from 'firebase/auth';
import { auth } from '../firebase';
import {
  adminUpdateBookingStatus,
  formatLocalDate,
  seedSampleOperationsData,
  sendNearQueueLineAlert,
} from '../lib/firestoreService';
import {
  BookingRecord,
  BookingStatus,
  NotificationSettings,
  TIME_SLOTS,
} from '../types';
import { BookingStatusLabel } from './StatusLabel';

interface DailyDashboardViewProps {
  user: User | null;
  isAdmin: boolean;
  bookings: BookingRecord[];
  notificationSettings: NotificationSettings | null;
  onSignIn: () => Promise<void>;
}

export const DailyDashboardView: React.FC<DailyDashboardViewProps> = ({
  user,
  isAdmin,
  bookings,
  notificationSettings,
  onSignIn,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>(() => formatLocalDate(new Date()));
  const [statusFilter, setStatusFilter] = useState<'all' | BookingStatus>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [sendingSummary, setSendingSummary] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string>('');

  const dailyBookings = useMemo(() => {
    return bookings
      .filter((b) => b.bookingDate === selectedDate)
      .sort((a, b) => a.timeSlot.localeCompare(b.timeSlot));
  }, [bookings, selectedDate]);

  const filteredBookings = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return dailyBookings.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.queueCode.toLowerCase().includes(q) ||
        b.customerName.toLowerCase().includes(q) ||
        b.customerPhone.toLowerCase().includes(q) ||
        b.serviceName.toLowerCase().includes(q)
      );
    });
  }, [dailyBookings, statusFilter, searchTerm]);

  const metrics = useMemo(() => {
    const total = dailyBookings.length;
    const active = dailyBookings.filter(
      (b) => b.status === 'pending' || b.status === 'confirmed' || b.status === 'in_service'
    ).length;
    const completed = dailyBookings.filter((b) => b.status === 'completed').length;
    const cancelled = dailyBookings.filter((b) => b.status === 'cancelled').length;
    const revenue = dailyBookings
      .filter((b) => b.status !== 'cancelled')
      .reduce((acc, cur) => acc + (cur.servicePrice || 0), 0);
    const completionDenom = total - cancelled;
    const completionRate = completionDenom > 0 ? Math.round((completed / completionDenom) * 100) : 0;
    return { total, active, completed, cancelled, revenue, completionRate };
  }, [dailyBookings]);

  const hourlyData = useMemo(() => {
    return TIME_SLOTS.map((slot) => {
      const slotItems = dailyBookings.filter((b) => b.timeSlot === slot && b.status !== 'cancelled');
      return {
        hour: slot,
        count: slotItems.length,
        revenue: slotItems.reduce((s, b) => s + (b.servicePrice || 0), 0),
      };
    });
  }, [dailyBookings]);

  const handleStatusChange = async (booking: BookingRecord, status: BookingStatus) => {
    setBusyId(booking.id);
    setToastMsg('');
    try {
      const res = await adminUpdateBookingStatus(
        booking,
        status,
        notificationSettings?.includePriceInAlert ?? true
      );
      setToastMsg(
        `อัปเดตคิว ${booking.queueCode} เรียบร้อย · LINE: ${
          res.lineStatus === 'sent' ? 'ส่งแจ้งเตือนแล้ว' : 'บันทึกพรีวิวแจ้งเตือนแล้ว'
        }`
      );
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : 'ไม่สามารถอัปเดตสถานะได้');
    } finally {
      setBusyId(null);
    }
  };

  const handleNearQueueAlert = async (booking: BookingRecord) => {
    setBusyId(booking.id);
    setToastMsg('');
    try {
      const res = await sendNearQueueLineAlert(
        booking,
        notificationSettings?.includePriceInAlert ?? true
      );
      setToastMsg(
        `แจ้งเตือนใกล้ถึงคิว ${booking.queueCode} เรียบร้อย · LINE: ${
          res.lineStatus === 'sent' ? 'ส่งเข้า LINE แล้ว' : 'บันทึกพรีวิวพร้อมส่งแล้ว'
        }`
      );
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : 'ไม่สามารถส่งแจ้งเตือนใกล้ถึงคิวได้');
    } finally {
      setBusyId(null);
    }
  };

  const handleSeedData = async () => {
    setSeeding(true);
    setToastMsg('');
    try {
      await seedSampleOperationsData();
      setToastMsg('สร้างข้อมูลตัวอย่างคิววันนี้ ลูกค้า และสถิติย้อนหลัง 30 วันเรียบร้อยแล้ว');
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : 'ไม่สามารถสร้างข้อมูลตัวอย่างได้');
    } finally {
      setSeeding(false);
    }
  };

  const handleSendDailySummaryLine = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setSendingSummary(true);
    setToastMsg('');
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/line/daily-summary', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          date: selectedDate,
          totalBookings: metrics.total,
          confirmedCount: metrics.active,
          completedCount: metrics.completed,
          cancelledCount: metrics.cancelled,
          revenue: metrics.revenue,
        }),
      });
      const data = (await res.json()) as {
        deliveryStatus?: string;
        configured?: boolean;
        messagePreview?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'เกิดข้อผิดพลาด');
      setToastMsg(
        data.deliveryStatus === 'sent'
          ? 'ส่งสรุปผลการจองรายวันเข้า LINE สำเร็จแล้ว'
          : `สร้างข้อความสรุปรายวันพร้อมส่งแล้ว (${data.configured ? 'LINE' : 'Preview Mode'}): ${data.messagePreview?.split('\n')[0] || ''}`
      );
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : 'ไม่สามารถส่งสรุปรายวันได้');
    } finally {
      setSendingSummary(false);
    }
  };

  if (!user || !isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-lg mx-auto my-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">พื้นที่สำหรับผู้ดูแลระบบและเจ้าหน้าที่ (RBAC)</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          แดชบอร์ดสรุปผลรายวันและข้อมูลคิวลูกค้าทั้งหมดถูกป้องกันด้วยระบบควบคุมสิทธิ์ระดับแถว (Zero-Trust Security) กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบ
        </p>
        {!user ? (
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors min-h-[44px]"
          >
            <LogIn className="w-4 h-4" />
            <span>เข้าสู่ระบบผู้ดูแลด้วย Google</span>
          </button>
        ) : (
          <p className="text-xs text-slate-500 font-mono-num">
            บัญชีปัจจุบัน: {user.email} (ยังไม่มีสิทธิ์ผู้ดูแลระบบ)
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-teal-700">แดชบอร์ดปฏิบัติการรายวัน</p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">สรุปผลการจองคิวและสถานะให้บริการ</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="pl-9 pr-3 py-2 text-sm font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>

          <button
            type="button"
            disabled={sendingSummary}
            onClick={() => void handleSendDailySummaryLine()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#06C755] rounded-lg hover:brightness-95 disabled:opacity-60 transition-all whitespace-nowrap min-h-[40px]"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{sendingSummary ? 'กำลังส่ง...' : 'ส่งสรุปรายวันเข้า LINE'}</span>
          </button>

          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeedData()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap min-h-[40px]"
          >
            <Database className="w-3.5 h-3.5" />
            <span>{seeding ? 'กำลังสร้างข้อมูล...' : 'สร้างข้อมูลตัวอย่าง 30 วัน'}</span>
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="p-3.5 text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-teal-700 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">จำนวนคิวจอง ({selectedDate})</p>
          <p className="text-3xl font-bold text-slate-900 font-mono-num mt-2">{metrics.total}</p>
          <p className="text-xs text-slate-500 mt-1 font-mono-num">
            ยกเลิก {metrics.cancelled} คิว
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">คิวรอดำเนินการ / กำลังรับบริการ</p>
          <p className="text-3xl font-bold text-teal-700 font-mono-num mt-2">{metrics.active}</p>
          <p className="text-xs text-slate-500 mt-1">พร้อมเรียกคิวตามลำดับเวลา</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">รายได้ประมาณการวันนี้</p>
          <p className="text-3xl font-bold text-slate-900 font-mono-num mt-2">
            ฿{metrics.revenue.toLocaleString('th-TH')}
          </p>
          <p className="text-xs text-slate-500 mt-1">คำนวณจากรายการที่ยังไม่ยกเลิก</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">อัตราการเข้าใช้บริการสำเร็จ</p>
          <p className="text-3xl font-bold text-emerald-700 font-mono-num mt-2">
            {metrics.completionRate}%
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono-num">
            เสร็จสิ้น {metrics.completed} รายการ
          </p>
        </div>
      </div>

      {/* Hourly Distribution + Queue Operations Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">ความหนาแน่นคิวรายชั่วโมง</h2>
            <p className="text-xs text-slate-500 mt-0.5">จำนวนคิวที่ไม่ถูกยกเลิกแยกตามช่วงเวลา</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourlyData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="hour" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value) => [`${value} คิว`, 'จำนวนการจอง']}
                  contentStyle={{
                    fontSize: '12px',
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                  }}
                />
                <Bar dataKey="count" fill="#0F766E" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              {(
                [
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'pending', label: 'รอยืนยัน' },
                  { id: 'confirmed', label: 'ยืนยันแล้ว' },
                  { id: 'in_service', label: 'กำลังให้บริการ' },
                  { id: 'completed', label: 'เสร็จสิ้น' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ค้นหาคิว / ชื่อ / เบอร์..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>
          </div>

          {filteredBookings.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm font-medium text-slate-800">ยังไม่มีรายการจองคิวสำหรับวันที่ {selectedDate}</p>
              <p className="text-xs text-slate-500">
                ลูกค้าสามารถจองคิวผ่านหน้าจองออนไลน์ หรือกดปุ่ม &ldquo;สร้างข้อมูลตัวอย่าง 30 วัน&rdquo; ด้านบนเพื่อทดสอบแดชบอร์ด
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4 whitespace-nowrap">เวลา / รหัสคิว</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">ลูกค้า &amp; บริการ</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">สถานะ</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">ค่าบริการ</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">จัดการคิว</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredBookings.map((bk) => (
                    <tr key={bk.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <div className="font-mono-num text-xs font-semibold text-slate-900">{bk.timeSlot} น.</div>
                        <div className="font-mono-num text-[11px] text-teal-700 mt-0.5">{bk.queueCode}</div>
                      </td>
                      <td className="py-3 px-4 align-top min-w-[200px]">
                        <div className="font-medium text-slate-900 text-sm">{bk.customerName}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          <span className="font-mono-num">{bk.customerPhone}</span> · {bk.serviceName}
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <BookingStatusLabel status={bk.status} />
                      </td>
                      <td className="py-3 px-4 align-top text-right font-mono-num text-xs font-semibold text-slate-900 whitespace-nowrap">
                        ฿{bk.servicePrice.toLocaleString('th-TH')}
                      </td>
                      <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {(bk.status === 'pending' || bk.status === 'confirmed') && (
                            <button
                              type="button"
                              disabled={busyId === bk.id}
                              onClick={() => void handleNearQueueAlert(bk)}
                              title="ส่งข้อความแจ้งเตือนใกล้ถึงคิวทาง LINE"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-colors"
                            >
                              <BellRing className="w-3 h-3" />
                              <span>ใกล้ถึงคิว</span>
                            </button>
                          )}
                          {bk.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyId === bk.id}
                              onClick={() => void handleStatusChange(bk, 'confirmed')}
                              className="px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 transition-colors"
                            >
                              ยืนยัน
                            </button>
                          )}
                          {bk.status === 'confirmed' && (
                            <button
                              type="button"
                              disabled={busyId === bk.id}
                              onClick={() => void handleStatusChange(bk, 'in_service')}
                              className="px-2.5 py-1 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 transition-colors"
                            >
                              เรียกคิว
                            </button>
                          )}
                          {(bk.status === 'in_service' || bk.status === 'confirmed') && (
                            <button
                              type="button"
                              disabled={busyId === bk.id}
                              onClick={() => void handleStatusChange(bk, 'completed')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>เสร็จสิ้น</span>
                            </button>
                          )}
                          {bk.status !== 'completed' && bk.status !== 'cancelled' && (
                            <button
                              type="button"
                              disabled={busyId === bk.id}
                              onClick={() => void handleStatusChange(bk, 'cancelled')}
                              className="px-2.5 py-1 text-xs font-medium text-rose-700 bg-white border border-slate-200 rounded-md hover:bg-rose-50 transition-colors"
                            >
                              ยกเลิก
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

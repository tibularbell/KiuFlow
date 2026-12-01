import React, { useMemo, useState } from 'react';
import { Calendar, Clock, LogIn, Plus, Search, XCircle } from 'lucide-react';
import type { User } from 'firebase/auth';
import { cancelOwnBooking } from '../lib/firestoreService';
import { BookingRecord, BookingStatus } from '../types';
import { BookingStatusLabel } from './StatusLabel';

interface MyBookingsViewProps {
  user: User | null;
  bookings: BookingRecord[];
  loading: boolean;
  onSignIn: () => Promise<void>;
  onGoToBook: () => void;
}

export const MyBookingsView: React.FC<MyBookingsViewProps> = ({
  user,
  bookings,
  loading,
  onSignIn,
  onGoToBook,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | BookingStatus>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string>('');

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return bookings.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.queueCode.toLowerCase().includes(q) ||
        b.serviceName.toLowerCase().includes(q) ||
        b.bookingDate.includes(q)
      );
    });
  }, [bookings, statusFilter, searchTerm]);

  const handleCancel = async (booking: BookingRecord) => {
    setCancellingId(booking.id);
    setFeedback('');
    try {
      await cancelOwnBooking(booking);
      setFeedback(`ยกเลิกคิว ${booking.queueCode} เรียบร้อยแล้ว และส่งแจ้งเตือนผ่าน LINE แล้ว`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'ไม่สามารถยกเลิกคิวได้');
    } finally {
      setCancellingId(null);
    }
  };

  if (!user) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto my-8 space-y-4">
        <h2 className="text-xl font-bold text-slate-900">เข้าสู่ระบบเพื่อตรวจสอบสถานะคิวของคุณ</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          ข้อมูลการจองคิวทั้งหมดถูกแยกสิทธิ์การเข้าถึงตามบัญชีผู้ใช้งานเพื่อความปลอดภัยสูงสุด กรุณาเข้าสู่ระบบด้วย Google เพื่อดูบัตรคิวของคุณ
        </p>
        <button
          type="button"
          onClick={() => void onSignIn()}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors min-h-[44px]"
        >
          <LogIn className="w-4 h-4" />
          <span>เข้าสู่ระบบด้วย Google</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-medium text-teal-700">ติดตามสถานะแบบเรียลไทม์</p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">รายการจองคิวของฉัน</h1>
        </div>
        <button
          type="button"
          onClick={onGoToBook}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <Plus className="w-4 h-4" />
          <span>จองคิวใหม่</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              { id: 'all', label: 'ทั้งหมด' },
              { id: 'pending', label: 'รอยืนยัน' },
              { id: 'confirmed', label: 'ยืนยันแล้ว' },
              { id: 'in_service', label: 'กำลังให้บริการ' },
              { id: 'completed', label: 'เสร็จสิ้น' },
              { id: 'cancelled', label: 'ยกเลิก' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ค้นหารหัสคิวหรือชื่อบริการ..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          />
        </div>
      </div>

      {feedback && (
        <div className="p-3.5 text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg">
          {feedback}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <p className="text-base font-semibold text-slate-900">ยังไม่มีรายการจองคิวในหมวดหมู่นี้</p>
          <p className="text-sm text-slate-500">เลือกบริการและช่วงเวลาที่สะดวกเพื่อสร้างบัตรคิวดิจิทัลของคุณ</p>
          <button
            type="button"
            onClick={onGoToBook}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
          >
            จองคิวบริการเลย
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((bk) => {
            const canCancel = bk.status === 'pending' || bk.status === 'confirmed';
            return (
              <div
                key={bk.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="font-mono-num text-sm font-bold text-teal-800">
                        {bk.queueCode}
                      </span>
                      <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                        {bk.serviceName}
                      </h3>
                    </div>
                    <BookingStatusLabel status={bk.status} />
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 font-mono-num">
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {bk.bookingDate}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {bk.timeSlot} น. ({bk.durationMin} นาที)
                    </span>
                    <span className="font-semibold text-slate-900">
                      ฿{bk.servicePrice.toLocaleString('th-TH')}
                    </span>
                  </div>

                  {bk.notes && (
                    <p className="text-xs text-slate-500 bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
                      หมายเหตุ: {bk.notes}
                    </p>
                  )}
                </div>

                {canCancel && (
                  <div className="pt-3 border-t border-slate-100 flex justify-end">
                    <button
                      type="button"
                      disabled={cancellingId === bk.id}
                      onClick={() => void handleCancel(bk)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 disabled:opacity-60 transition-colors"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{cancellingId === bk.id ? 'กำลังยกเลิก...' : 'ยกเลิกคิวนี้'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Lock,
  LogIn,
  MessageSquare,
  Send,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { auth } from '../firebase';
import {
  adminAddStaffRole,
  adminRemoveStaffRole,
  adminSaveNotificationSettings,
  DEFAULT_NOTIFICATION_SETTINGS,
} from '../lib/firestoreService';
import {
  AdminUserRecord,
  BOOTSTRAP_ADMIN_EMAIL,
  LineNotificationLog,
  NotificationSettings,
  SecurityAuditLog,
  ServerLineStatus,
} from '../types';

interface LineSecurityViewProps {
  user: User | null;
  isAdmin: boolean;
  lineLogs: LineNotificationLog[];
  auditLogs: SecurityAuditLog[];
  adminUsers: AdminUserRecord[];
  notificationSettings: NotificationSettings | null;
  onSignIn: () => Promise<void>;
}

export const LineSecurityView: React.FC<LineSecurityViewProps> = ({
  user,
  isAdmin,
  lineLogs,
  auditLogs,
  adminUsers,
  notificationSettings,
  onSignIn,
}) => {
  const [serverLineStatus, setServerLineStatus] = useState<ServerLineStatus | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<'booking_created' | 'booking_near_queue'>('booking_created');
  const [settingsForm, setSettingsForm] = useState({
    notifyOnNewBooking: notificationSettings?.notifyOnNewBooking ?? DEFAULT_NOTIFICATION_SETTINGS.notifyOnNewBooking,
    notifyOnConfirmed: notificationSettings?.notifyOnConfirmed ?? DEFAULT_NOTIFICATION_SETTINGS.notifyOnConfirmed,
    notifyOnCancelled: notificationSettings?.notifyOnCancelled ?? DEFAULT_NOTIFICATION_SETTINGS.notifyOnCancelled,
    notifyDailySummary: notificationSettings?.notifyDailySummary ?? DEFAULT_NOTIFICATION_SETTINGS.notifyDailySummary,
    dailySummaryTime: notificationSettings?.dailySummaryTime ?? DEFAULT_NOTIFICATION_SETTINGS.dailySummaryTime,
    includePriceInAlert: notificationSettings?.includePriceInAlert ?? DEFAULT_NOTIFICATION_SETTINGS.includePriceInAlert,
  });

  const [testingLine, setTestingLine] = useState<boolean>(false);
  const [savingSettings, setSavingSettings] = useState<boolean>(false);
  const [staffUid, setStaffUid] = useState<string>('');
  const [staffEmail, setStaffEmail] = useState<string>('');
  const [staffRole, setStaffRole] = useState<'staff' | 'admin'>('staff');
  const [addingStaff, setAddingStaff] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>('');

  useEffect(() => {
    if (notificationSettings) {
      setSettingsForm({
        notifyOnNewBooking: notificationSettings.notifyOnNewBooking,
        notifyOnConfirmed: notificationSettings.notifyOnConfirmed,
        notifyOnCancelled: notificationSettings.notifyOnCancelled,
        notifyDailySummary: notificationSettings.notifyDailySummary,
        dailySummaryTime: notificationSettings.dailySummaryTime,
        includePriceInAlert: notificationSettings.includePriceInAlert,
      });
    }
  }, [notificationSettings]);

  useEffect(() => {
    let active = true;
    async function loadLineStatus() {
      if (!user || !isAdmin) return;
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/line/status', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok && active) {
          const data = (await res.json()) as ServerLineStatus;
          setServerLineStatus(data);
        }
      } catch {
        // non-blocking
      }
    }
    void loadLineStatus();
    return () => {
      active = false;
    };
  }, [user, isAdmin]);

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setFeedback('');
    try {
      await adminSaveNotificationSettings(settingsForm);
      setFeedback('บันทึกการตั้งค่าการแจ้งเตือนผ่าน LINE เรียบร้อยแล้ว');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่าได้');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestLine = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setTestingLine(true);
    setFeedback('');
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/line/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      const data = (await res.json()) as {
        deliveryStatus?: string;
        configured?: boolean;
        messagePreview?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถทดสอบส่งข้อความได้');
      setFeedback(
        data.deliveryStatus === 'sent'
          ? 'ส่งข้อความทดสอบเข้า LINE สำเร็จแล้ว'
          : `การเชื่อมต่อพร้อมใช้งาน (โหมดพรีวิว — เพิ่ม LINE_CHANNEL_ACCESS_TOKEN ใน Secrets เพื่อส่งจริง): "${data.messagePreview}"`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการทดสอบ LINE');
    } finally {
      setTestingLine(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingStaff(true);
    setFeedback('');
    try {
      await adminAddStaffRole(staffUid, staffEmail, staffRole);
      setStaffUid('');
      setStaffEmail('');
      setFeedback('เพิ่มสิทธิ์เจ้าหน้าที่เรียบร้อยแล้ว');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'ไม่สามารถเพิ่มสิทธิ์ได้');
    } finally {
      setAddingStaff(false);
    }
  };

  if (!user || !isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-lg mx-auto my-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">ศูนย์ตั้งค่า LINE และระบบความปลอดภัยขั้นสูง</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          การจัดการ Webhook, ประวัติการส่งแจ้งเตือน LINE, สิทธิ์ผู้ดูแลระบบ (RBAC) และบันทึกตรวจสอบความปลอดภัยสงวนสิทธิ์เฉพาะผู้ดูแลระบบเท่านั้น
        </p>
        {!user && (
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors min-h-[44px]"
          >
            <LogIn className="w-4 h-4" />
            <span>เข้าสู่ระบบผู้ดูแลด้วย Google</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="pb-5 border-b border-slate-200">
        <p className="text-xs font-medium text-teal-700">การเชื่อมต่อ LINE Messaging API และความปลอดภัย</p>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">ตั้งค่าแจ้งเตือนผ่าน LINE และศูนย์ตรวจสอบความปลอดภัย</h1>
      </div>

      {feedback && (
        <div className="p-3.5 text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg">
          {feedback}
        </div>
      )}

      {/* Row 1: LINE Configuration + Flex Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <MessageSquare className="w-5 h-5 text-[#06C755]" />
              <h2 className="text-base font-semibold text-slate-900">เวิร์กโฟลว์การแจ้งเตือนผ่าน LINE</h2>
            </div>
            <button
              type="button"
              disabled={testingLine}
              onClick={() => void handleTestLine()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#06C755] rounded-lg hover:brightness-95 disabled:opacity-60 transition-all"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{testingLine ? 'กำลังทดสอบ...' : 'ทดสอบส่งข้อความ LINE'}</span>
            </button>
          </div>

          {/* Server-Side Secret Readiness Indicators (Read-only, zero secrets exposed) */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2.5">
            <p className="text-xs font-semibold text-slate-800">สถานะค่าความลับฝั่งเซิร์ฟเวอร์ (Secrets Panel)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    serverLineStatus?.channelConfigured ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <span className="font-mono-num text-slate-700">
                  Messaging Token: {serverLineStatus?.channelConfigured ? 'เชื่อมต่อแล้ว' : 'โหมดพรีวิว'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    serverLineStatus?.lineLoginConfigured ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <span className="font-mono-num text-slate-700">
                  LINE Login OAuth: {serverLineStatus?.lineLoginConfigured ? 'เปิดใช้งานแล้ว' : 'รอกำหนด'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    serverLineStatus?.adminRecipientConfigured ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <span className="font-mono-num text-slate-700">
                  Admin ID: {serverLineStatus?.adminRecipientConfigured ? 'กำหนดแล้ว' : 'Broadcast'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    serverLineStatus?.webhookSecretConfigured ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <span className="font-mono-num text-slate-700">
                  Webhook HMAC: {serverLineStatus?.webhookSecretConfigured ? 'เปิดใช้งาน' : 'รอกำหนด'}
                </span>
              </div>
            </div>
            {serverLineStatus?.callbackUrl && (
              <div className="pt-2 border-t border-slate-200">
                <p className="text-[11px] font-medium text-slate-700">LINE Login Callback URL:</p>
                <code className="block mt-1 px-2.5 py-1.5 text-[11px] font-mono-num bg-white border border-slate-200 rounded text-slate-800 break-all">
                  {serverLineStatus.callbackUrl}
                </code>
              </div>
            )}
            <p className="text-[11px] text-slate-500">
              เพื่อความปลอดภัยสูงสุด โทเค็น LINE Messaging API และ LINE Login Secret ถูกอ่านเฉพาะในเซิร์ฟเวอร์ผ่านตัวแปรสภาพแวดล้อมเท่านั้น ไม่มีการจัดเก็บหรือส่งผ่านเบราว์เซอร์
            </p>
          </div>

          <div className="space-y-3">
            {[
              { key: 'notifyOnNewBooking', label: 'แจ้งเตือนทันทีเมื่อลูกค้าจองคิวใหม่' },
              { key: 'notifyOnConfirmed', label: 'แจ้งเตือนเมื่อเจ้าหน้าที่ยืนยันคิวบริการ' },
              { key: 'notifyOnCancelled', label: 'แจ้งเตือนเมื่อมีการยกเลิกคิวบริการ' },
              { key: 'notifyDailySummary', label: 'เปิดใช้งานรายงานสรุปผลคิวรายวันเข้า LINE' },
              { key: 'includePriceInAlert', label: 'แสดงยอดค่าบริการในข้อความแจ้งเตือน' },
            ].map((item) => {
              const checked = settingsForm[item.key as keyof typeof settingsForm] as boolean;
              return (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 last:border-0 cursor-pointer"
                >
                  <span className="text-sm text-slate-800">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setSettingsForm((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                  />
                </label>
              );
            })}

            <div className="flex items-center justify-between gap-4 pt-1">
              <label htmlFor="daily-summary-time" className="text-sm text-slate-800">
                เวลาส่งสรุปผลประจำวัน
              </label>
              <input
                id="daily-summary-time"
                type="time"
                value={settingsForm.dailySummaryTime}
                onChange={(e) =>
                  setSettingsForm((prev) => ({ ...prev, dailySummaryTime: e.target.value }))
                }
                className="px-3 py-1.5 text-sm font-mono-num border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              disabled={savingSettings}
              onClick={() => void handleSaveSettings()}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-60 transition-colors"
            >
              {savingSettings ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่าแจ้งเตือน'}
            </button>
          </div>
        </div>

        {/* Live LINE Flex Message Preview */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">ตัวอย่างข้อความ LINE Flex Message</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setPreviewTemplate('booking_created')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                  previewTemplate === 'booking_created' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                จองสำเร็จ
              </button>
              <button
                type="button"
                onClick={() => setPreviewTemplate('booking_near_queue')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                  previewTemplate === 'booking_near_queue' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                ใกล้ถึงคิว
              </button>
            </div>
          </div>
          <div className="bg-[#849EBF] p-5 rounded-xl">
            <div className="bg-white rounded-xl overflow-hidden shadow-sm max-w-xs mx-auto">
              <div
                className={`px-4 py-3 text-white ${
                  previewTemplate === 'booking_near_queue' ? 'bg-[#D97706]' : 'bg-[#0F766E]'
                }`}
              >
                <p className="text-[11px] opacity-80 font-semibold">KiuFlow Booking Alert</p>
                <p className="text-sm font-bold mt-0.5">
                  {previewTemplate === 'booking_near_queue' ? 'ใกล้ถึงคิวของคุณแล้ว' : 'จองคิวบริการสำเร็จ'}
                </p>
              </div>
              <div className="p-4 space-y-2 text-xs">
                <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                  <p className="text-[10px] text-slate-500">หมายเลขคิวของคุณ</p>
                  <p className="font-mono-num text-base font-bold text-slate-900">Q-261201-A103</p>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">บริการ</span>
                  <span className="font-semibold text-slate-900 text-right">ปรึกษาสุขภาพเฉพาะบุคคล</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">วันและเวลา</span>
                  <span className="font-mono-num font-semibold text-slate-900">2026-12-01 · 13:00 น.</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">สถานะ</span>
                  <span
                    className={`font-semibold ${
                      previewTemplate === 'booking_near_queue' ? 'text-amber-700' : 'text-teal-700'
                    }`}
                  >
                    {previewTemplate === 'booking_near_queue' ? 'เตรียมตัวเข้ารับบริการ' : 'รอยืนยันคิว'}
                  </span>
                </div>
                {settingsForm.includePriceInAlert && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">ค่าบริการ</span>
                    <span className="font-mono-num font-semibold text-slate-900">฿1,800</span>
                  </div>
                )}
                <p className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 leading-relaxed">
                  {previewTemplate === 'booking_near_queue'
                    ? 'อีก 1–2 คิวจะถึงคิวของคุณ กรุณาเตรียมตัวที่บริเวณจุดรอรับบริการ'
                    : 'ระบบบันทึกคิวของคุณแล้ว และจะแจ้งเตือนผ่าน LINE เมื่อใกล้ถึงคิว'}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <h3 className="text-xs font-semibold text-slate-700">ประวัติการส่งแจ้งเตือนล่าสุด</h3>
            {lineLogs.length === 0 ? (
              <p className="text-xs text-slate-500">ยังไม่มีประวัติการส่งข้อความ</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-52 overflow-y-auto border border-slate-200 rounded-lg">
                {lineLogs.slice(0, 8).map((log) => (
                  <div key={log.id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-num font-semibold text-slate-900">
                        {log.queueCode || log.eventType}
                      </span>
                      <span
                        className={
                          log.deliveryStatus === 'sent'
                            ? 'text-emerald-700 font-medium'
                            : log.deliveryStatus === 'preview_only'
                            ? 'text-amber-700 font-medium'
                            : 'text-rose-700 font-medium'
                        }
                      >
                        {log.deliveryStatus === 'sent'
                          ? 'ส่งแล้ว'
                          : log.deliveryStatus === 'preview_only'
                          ? 'พรีวิว'
                          : 'ไม่สำเร็จ'}
                      </span>
                    </div>
                    <p className="text-slate-600 line-clamp-2">{log.messagePreview}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Security Controls, RBAC & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
            <KeyRound className="w-5 h-5 text-teal-700" />
            <h2 className="text-base font-semibold text-slate-900">การควบคุมสิทธิ์ผู้ดูแล (RBAC)</h2>
          </div>

          <div className="space-y-2">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
              <div>
                <p className="font-semibold text-slate-900">{BOOTSTRAP_ADMIN_EMAIL}</p>
                <p className="text-slate-500">ผู้ดูแลระบบหลัก (Verified Super Admin)</p>
              </div>
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
            </div>

            {adminUsers.map((adm) => (
              <div
                key={adm.uid}
                className="p-3 border border-slate-200 rounded-lg flex items-center justify-between text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">{adm.email}</p>
                  <p className="text-slate-500 font-mono-num truncate">
                    {adm.role.toUpperCase()} · {adm.uid}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void adminRemoveStaffRole(adm)}
                  className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md shrink-0"
                  title="ถอดถอนสิทธิ์"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddStaff} className="space-y-3 pt-2 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-800">เพิ่มสิทธิ์เจ้าหน้าที่ / ผู้ดูแลระบบ</p>
            <input
              type="text"
              required
              value={staffUid}
              onChange={(e) => setStaffUid(e.target.value)}
              placeholder="Firebase User UID"
              className="w-full px-3 py-2 text-xs font-mono-num border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="อีเมลเจ้าหน้าที่"
                className="col-span-2 px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as 'staff' | 'admin')}
                className="px-2 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="staff">Staff</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={addingStaff}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{addingStaff ? 'กำลังบันทึก...' : 'เพิ่มสิทธิ์เจ้าหน้าที่'}</span>
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-teal-700" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">บันทึกตรวจสอบความปลอดภัย (Audit Log)</h2>
                <p className="text-xs text-slate-500">บันทึกทุกการเปลี่ยนแปลงสำคัญแบบแก้ไขย้อนหลังไม่ได้ (Immutable)</p>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            {auditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">ยังไม่มีรายการบันทึกในขณะนี้</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4 whitespace-nowrap">เหตุการณ์</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">ผู้ดำเนินการ</th>
                    <th className="py-2.5 px-4">รายละเอียด</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-4 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                        {log.actorEmail}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{log.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

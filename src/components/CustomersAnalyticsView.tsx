import React, { useMemo, useState } from 'react';
import {
  Database,
  Download,
  Edit3,
  Lock,
  LogIn,
  Plus,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { User } from 'firebase/auth';
import {
  adminSaveCustomer,
  exportCustomersCsv,
  seedSampleOperationsData,
} from '../lib/firestoreService';
import {
  BookingRecord,
  CUSTOMER_TIER_LABELS,
  CustomerRecord,
  CustomerTier,
  DailyAnalyticsRecord,
  ServiceItem,
  VALIDATION_LIMITS,
} from '../types';

interface CustomersAnalyticsViewProps {
  user: User | null;
  isAdmin: boolean;
  customers: CustomerRecord[];
  bookings: BookingRecord[];
  dailyAnalytics: DailyAnalyticsRecord[];
  services: ServiceItem[];
  onSignIn: () => Promise<void>;
}

export const CustomersAnalyticsView: React.FC<CustomersAnalyticsViewProps> = ({
  user,
  isAdmin,
  customers,
  bookings,
  dailyAnalytics,
  services,
  onSignIn,
}) => {
  const [rangeDays, setRangeDays] = useState<7 | 30 | 90>(30);
  const [chartMetric, setChartMetric] = useState<'visitors' | 'revenue'>('visitors');
  const [tierFilter, setTierFilter] = useState<'all' | CustomerTier>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [seeding, setSeeding] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>('');

  // Customer Drawer / Modal state
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [isAddingCustomer, setIsAddingCustomer] = useState<boolean>(false);
  const [formName, setFormName] = useState<string>('');
  const [formPhone, setFormPhone] = useState<string>('');
  const [formEmail, setFormEmail] = useState<string>('');
  const [formLineId, setFormLineId] = useState<string>('');
  const [formTier, setFormTier] = useState<CustomerTier>('standard');
  const [formNotes, setFormNotes] = useState<string>('');
  const [formConsent, setFormConsent] = useState<boolean>(true);
  const [savingCustomer, setSavingCustomer] = useState<boolean>(false);

  const slicedAnalytics = useMemo(() => {
    const sorted = [...dailyAnalytics].sort((a, b) => a.date.localeCompare(b.date));
    return sorted.slice(-rangeDays).map((row) => ({
      ...row,
      shortDate: row.date.slice(5),
    }));
  }, [dailyAnalytics, rangeDays]);

  const analyticsSummary = useMemo(() => {
    if (slicedAnalytics.length === 0) {
      return {
        totalVisitors: 0,
        avgDailyVisitors: 0,
        totalRevenue: 0,
        completionRate: 0,
        peakHour: '10:00',
      };
    }
    const totalVisitors = slicedAnalytics.reduce((s, d) => s + d.completedCount, 0);
    const totalBookings = slicedAnalytics.reduce((s, d) => s + d.totalBookings, 0);
    const totalCancelled = slicedAnalytics.reduce((s, d) => s + d.cancelledCount, 0);
    const totalRevenue = slicedAnalytics.reduce((s, d) => s + d.revenue, 0);
    const avgDailyVisitors = Math.round((totalVisitors / slicedAnalytics.length) * 10) / 10;
    const denom = totalBookings - totalCancelled;
    const completionRate = denom > 0 ? Math.round((totalVisitors / denom) * 100) : 0;

    const hourFreq: Record<string, number> = {};
    slicedAnalytics.forEach((d) => {
      hourFreq[d.peakHour] = (hourFreq[d.peakHour] || 0) + 1;
    });
    const peakHour =
      Object.entries(hourFreq).sort((a, b) => b[1] - a[1])[0]?.[0] || '10:00';

    return { totalVisitors, avgDailyVisitors, totalRevenue, completionRate, peakHour };
  }, [slicedAnalytics]);

  const serviceBreakdown = useMemo(() => {
    const counts: Record<string, { name: string; count: number; revenue: number }> = {};
    services.forEach((svc) => {
      counts[svc.id] = {
        name: svc.category,
        count: 0,
        revenue: 0,
      };
    });
    bookings.forEach((bk) => {
      if (bk.status === 'cancelled') return;
      if (!counts[bk.serviceId]) {
        counts[bk.serviceId] = { name: bk.serviceName.slice(0, 18), count: 0, revenue: 0 };
      }
      counts[bk.serviceId].count += 1;
      counts[bk.serviceId].revenue += bk.servicePrice || 0;
    });
    return Object.values(counts);
  }, [bookings, services]);

  const filteredCustomers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return customers.filter((c) => {
      if (tierFilter !== 'all' && c.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });
  }, [customers, tierFilter, searchTerm]);

  const openAddModal = () => {
    setEditingCustomer(null);
    setIsAddingCustomer(true);
    setFormName('');
    setFormPhone('');
    setFormEmail('');
    setFormLineId('');
    setFormTier('standard');
    setFormNotes('');
    setFormConsent(true);
  };

  const openEditModal = (c: CustomerRecord) => {
    setIsAddingCustomer(false);
    setEditingCustomer(c);
    setFormName(c.fullName);
    setFormPhone(c.phone);
    setFormEmail(c.email);
    setFormLineId(c.lineUserId || '');
    setFormTier(c.tier);
    setFormNotes(c.notes || '');
    setFormConsent(c.consentPdpa);
  };

  const closeModal = () => {
    setEditingCustomer(null);
    setIsAddingCustomer(false);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback('');
    setSavingCustomer(true);
    try {
      await adminSaveCustomer({
        id: editingCustomer?.id,
        fullName: formName,
        phone: formPhone,
        email: formEmail,
        lineUserId: formLineId,
        tier: formTier,
        notes: formNotes,
        consentPdpa: formConsent,
        existing: editingCustomer || undefined,
      });
      setFeedback(editingCustomer ? 'บันทึกการแก้ไขข้อมูลลูกค้าแล้ว' : 'เพิ่มข้อมูลลูกค้าใหม่เรียบร้อยแล้ว');
      closeModal();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลลูกค้าได้');
    } finally {
      setSavingCustomer(false);
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await seedSampleOperationsData();
      setFeedback('สร้างข้อมูลสถิติย้อนหลัง 30 วันและรายชื่อลูกค้าตัวอย่างเรียบร้อยแล้ว');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการสร้างข้อมูล');
    } finally {
      setSeeding(false);
    }
  };

  if (!user || !isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-lg mx-auto my-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">ระบบข้อมูลลูกค้า (CRM) และวิเคราะห์สถิติย้อนหลัง</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          ข้อมูลส่วนบุคคลของลูกค้า (PII) และรายงานรายได้ย้อนหลังสงวนสิทธิ์เฉพาะผู้ดูแลระบบที่ผ่านการยืนยันตัวตนแล้วเท่านั้น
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
      {/* Section 1: Historical Analytics */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <p className="text-xs font-medium text-teal-700">การวิเคราะห์สถิติย้อนหลัง</p>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">แนวโน้มผู้เข้าใช้บริการและรายได้</h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              {([7, 30, 90] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRangeDays(days)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap font-mono-num ${
                    rangeDays === days
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {days} วัน
                </button>
              ))}
            </div>

            {slicedAnalytics.length === 0 && (
              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleSeed()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
              >
                <Database className="w-3.5 h-3.5" />
                <span>{seeding ? 'กำลังสร้างข้อมูล...' : 'สร้างข้อมูลสถิติตัวอย่าง'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">ผู้เข้าใช้บริการสะสม ({rangeDays} วัน)</p>
            <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1.5">
              {analyticsSummary.totalVisitors.toLocaleString('th-TH')}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">เฉลี่ยผู้เข้าใช้บริการต่อวัน</p>
            <p className="text-2xl font-bold text-teal-700 font-mono-num mt-1.5">
              {analyticsSummary.avgDailyVisitors} ราย
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">รายได้รวมช่วงเวลาที่เลือก</p>
            <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1.5">
              ฿{analyticsSummary.totalRevenue.toLocaleString('th-TH')}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">ช่วงเวลายอดนิยม / อัตราสำเร็จ</p>
            <p className="text-2xl font-bold text-slate-900 font-mono-num mt-1.5">
              {analyticsSummary.peakHour} · {analyticsSummary.completionRate}%
            </p>
          </div>
        </div>

        {/* Charts Row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">กราฟสถิติผู้เข้าใช้บริการย้อนหลัง</h2>
                <p className="text-xs text-slate-500">เปรียบเทียบปริมาณการเข้ารับบริการจริงรายวัน</p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setChartMetric('visitors')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    chartMetric === 'visitors' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  จำนวนผู้ใช้บริการ
                </button>
                <button
                  type="button"
                  onClick={() => setChartMetric('revenue')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    chartMetric === 'revenue' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  รายได้รายวัน
                </button>
              </div>
            </div>

            {slicedAnalytics.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-slate-500">
                ยังไม่มีข้อมูลสถิติย้อนหลัง กดปุ่ม &ldquo;สร้างข้อมูลสถิติตัวอย่าง&rdquo; เพื่อเริ่มต้นดูกราฟ
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={slicedAnalytics} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="kiuflowAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0F766E" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#0F766E" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="shortDate" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(val) =>
                        chartMetric === 'visitors'
                          ? [`${val} ราย`, 'ผู้เข้าใช้บริการสำเร็จ']
                          : [`฿${Number(val).toLocaleString('th-TH')}`, 'รายได้รายวัน']
                      }
                      labelFormatter={(label) => `วันที่ ${label}`}
                      contentStyle={{ fontSize: '12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}
                    />
                    <Area
                      type="monotone"
                      dataKey={chartMetric === 'visitors' ? 'completedCount' : 'revenue'}
                      stroke="#0F766E"
                      strokeWidth={2}
                      fill="url(#kiuflowAreaGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">สัดส่วนตามประเภทบริการ</h2>
              <p className="text-xs text-slate-500">ยอดจองสะสมแยกตามหมวดบริการ</p>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={serviceBreakdown} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                  <YAxis dataKey="name" type="category" width={92} tick={{ fontSize: 11, fill: '#334155' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => [`${val} คิว`, 'จำนวนจอง']}
                    contentStyle={{ fontSize: '12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}
                  />
                  <Bar dataKey="count" fill="#0D9488" radius={[0, 4, 4, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Customer CRM Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">ระบบจัดการข้อมูลลูกค้า (CRM &amp; PDPA)</h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono-num">
              ฐานข้อมูลลูกค้าทั้งหมด {customers.length} ราย · เข้ารหัสและจำกัดสิทธิ์เฉพาะผู้ดูแล
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              {(['all', 'standard', 'vip', 'corporate'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setTierFilter(tier)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tierFilter === tier ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {tier === 'all' ? 'ทั้งหมด' : CUSTOMER_TIER_LABELS[tier]}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ค้นหาชื่อ / เบอร์ / อีเมล..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <button
              type="button"
              onClick={() => exportCustomersCsv(filteredCustomers)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>ส่งออก CSV</span>
            </button>

            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>เพิ่มลูกค้า</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div className="mx-5 mt-4 p-3 text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-lg">
            {feedback}
          </div>
        )}

        {filteredCustomers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800">ไม่พบข้อมูลลูกค้าที่ตรงกับเงื่อนไข</p>
            <p className="text-xs text-slate-500">ระบบจะบันทึกประวัติลูกค้าอัตโนมัติเมื่อมีการจองคิว หรือกดปุ่มเพิ่มลูกค้า</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4 whitespace-nowrap">ชื่อลูกค้า</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">เบอร์ติดต่อ / อีเมล</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">ระดับสมาชิก</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">เข้าใช้บริการ</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">ยอดสะสม</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">PDPA</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">แก้ไข</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredCustomers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{c.fullName}</div>
                      {c.notes && <div className="text-xs text-slate-500 truncate max-w-xs">{c.notes}</div>}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono-num text-xs text-slate-900">{c.phone}</div>
                      <div className="text-xs text-slate-500">{c.email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                      {CUSTOMER_TIER_LABELS[c.tier]}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs text-slate-900 whitespace-nowrap">
                      {c.totalVisits} ครั้ง
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-slate-900 whitespace-nowrap">
                      ฿{c.totalSpent.toLocaleString('th-TH')}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span className={c.consentPdpa ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
                        {c.consentPdpa ? 'ยินยอมแล้ว' : 'รอยืนยัน'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditModal(c)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>จัดการ</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Customer Add/Edit Modal */}
      {(isAddingCustomer || editingCustomer) && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-5 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingCustomer ? 'แก้ไขข้อมูลลูกค้า' : 'เพิ่มข้อมูลลูกค้าใหม่'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ชื่อ-นามสกุล</label>
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.NAME_MAX}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">เบอร์โทรศัพท์</label>
                  <input
                    type="tel"
                    required
                    maxLength={24}
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ระดับสมาชิก</label>
                  <select
                    value={formTier}
                    onChange={(e) => setFormTier(e.target.value as CustomerTier)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-700"
                  >
                    <option value="standard">Standard</option>
                    <option value="vip">VIP</option>
                    <option value="corporate">Corporate</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">อีเมล</label>
                <input
                  type="email"
                  required
                  maxLength={160}
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">LINE User ID (สำหรับแจ้งเตือนตรง)</label>
                <input
                  type="text"
                  maxLength={VALIDATION_LIMITS.LINE_UID_MAX}
                  value={formLineId}
                  onChange={(e) => setFormLineId(e.target.value)}
                  placeholder="Uxxxxxxxxxxxxxxxx..."
                  className="w-full px-3 py-2 text-sm font-mono-num border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">บันทึกเพิ่มเติม (ความต้องการเฉพาะ)</label>
                <textarea
                  rows={2}
                  maxLength={VALIDATION_LIMITS.CUSTOMER_NOTES_MAX}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700 resize-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formConsent}
                  onChange={(e) => setFormConsent(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>ลูกค้ายินยอมการเก็บและประมวลผลข้อมูลตาม PDPA</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingCustomer}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-60"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{savingCustomer ? 'กำลังบันทึก...' : 'บันทึกข้อมูลลูกค้า'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

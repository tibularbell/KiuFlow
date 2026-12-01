/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { LogIn, LogOut, Menu, X } from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { BookingPortal } from './components/BookingPortal';
import { CustomersAnalyticsView } from './components/CustomersAnalyticsView';
import { DailyDashboardView } from './components/DailyDashboardView';
import { LineSecurityView } from './components/LineSecurityView';
import { MyBookingsView } from './components/MyBookingsView';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutAccount,
  testFirestoreConnection,
} from './firebase';
import {
  checkIsAdminUser,
  ensureInitialServicesForAdmin,
  linkLineProfileToCustomer,
} from './lib/firestoreService';
import {
  AdminUserRecord,
  BookingRecord,
  CustomerRecord,
  DailyAnalyticsRecord,
  LineNotificationLog,
  LineProfile,
  NotificationSettings,
  SecurityAuditLog,
  ServiceItem,
  SlotAvailability,
} from './types';

type ActiveTab = 'book' | 'my_queues' | 'dashboard' | 'analytics_crm' | 'line_security';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'book', label: 'จองคิวบริการ' },
  { id: 'my_queues', label: 'ติดตามคิว' },
  { id: 'dashboard', label: 'แดชบอร์ด' },
  { id: 'analytics_crm', label: 'ลูกค้า & สถิติ' },
  { id: 'line_security', label: 'LINE & ความปลอดภัย' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('book');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [authReady, setAuthReady] = useState<boolean>(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>('');
  const [lineProfile, setLineProfile] = useState<LineProfile | null>(null);
  const [lineLoginError, setLineLoginError] = useState<string>('');
  const [lineCallbackHint, setLineCallbackHint] = useState<string>('');

  // Public Firestore collections (Zero PII)
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [slotMap, setSlotMap] = useState<Record<string, SlotAvailability>>({});

  // User-scoped state
  const [myBookings, setMyBookings] = useState<BookingRecord[]>([]);
  const [myBookingsLoading, setMyBookingsLoading] = useState<boolean>(false);
  const [customerProfile, setCustomerProfile] = useState<CustomerRecord | null>(null);

  // Admin-scoped state
  const [allBookings, setAllBookings] = useState<BookingRecord[]>([]);
  const [allCustomers, setAllCustomers] = useState<CustomerRecord[]>([]);
  const [lineLogs, setLineLogs] = useState<LineNotificationLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings | null>(null);
  const [dailyAnalytics, setDailyAnalytics] = useState<DailyAnalyticsRecord[]>([]);

  // 1. Test Firestore connectivity & subscribe to auth state
  useEffect(() => {
    void testFirestoreConnection();

    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser && currentUser.emailVerified) {
        const adminFlag = await checkIsAdminUser(currentUser.uid, currentUser.email);
        setIsAdmin(adminFlag);
        if (adminFlag) {
          void ensureInitialServicesForAdmin();
        }
      } else {
        setIsAdmin(false);
      }
      setAuthReady(true);
    });

    return () => unsubAuth();
  }, []);

  // 2. Public Zero-PII listeners (services + slot_availability)
  useEffect(() => {
    const unsubServices = onSnapshot(
      collection(db, 'services'),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ServiceItem, 'id'>),
        }));
        setServices(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'services')
    );

    const unsubSlots = onSnapshot(
      collection(db, 'slot_availability'),
      (snap) => {
        const nextMap: Record<string, SlotAvailability> = {};
        snap.docs.forEach((d) => {
          nextMap[d.id] = { id: d.id, ...(d.data() as Omit<SlotAvailability, 'id'>) };
        });
        setSlotMap(nextMap);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'slot_availability')
    );

    return () => {
      unsubServices();
      unsubSlots();
    };
  }, []);

  // 3. Verified User-scoped listeners (my bookings + own customer profile)
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setMyBookings([]);
      setCustomerProfile(null);
      return;
    }

    setMyBookingsLoading(true);
    const myBookingsQuery = query(
      collection(db, 'bookings'),
      where('userId', '==', user.uid),
      orderBy('bookingDate', 'desc'),
      limit(100)
    );

    const unsubMyBookings = onSnapshot(
      myBookingsQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BookingRecord, 'id'>),
        }));
        setMyBookings(list);
        setMyBookingsLoading(false);
      },
      (err) => {
        setMyBookingsLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'bookings');
      }
    );

    const unsubCustomer = onSnapshot(
      doc(db, 'customers', user.uid),
      (snap) => {
        if (snap.exists()) {
          setCustomerProfile({ id: snap.id, ...(snap.data() as Omit<CustomerRecord, 'id'>) });
        } else {
          setCustomerProfile(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `customers/${user.uid}`)
    );

    return () => {
      unsubMyBookings();
      unsubCustomer();
    };
  }, [authReady, user]);

  // 4. Verified Admin-only listeners
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !isAdmin) {
      setAllBookings([]);
      setAllCustomers([]);
      setLineLogs([]);
      setAuditLogs([]);
      setAdminUsers([]);
      setNotificationSettings(null);
      setDailyAnalytics([]);
      return;
    }

    const unsubBookings = onSnapshot(
      query(collection(db, 'bookings'), orderBy('bookingDate', 'desc'), limit(200)),
      (snap) => {
        setAllBookings(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BookingRecord, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'bookings')
    );

    const unsubCustomers = onSnapshot(
      query(collection(db, 'customers'), limit(200)),
      (snap) => {
        setAllCustomers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CustomerRecord, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'customers')
    );

    const unsubLine = onSnapshot(
      query(collection(db, 'line_notifications'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        setLineLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LineNotificationLog, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'line_notifications')
    );

    const unsubAudit = onSnapshot(
      query(collection(db, 'security_audit_logs'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) => {
        setAuditLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SecurityAuditLog, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'security_audit_logs')
    );

    const unsubAdmins = onSnapshot(
      collection(db, 'admins'),
      (snap) => {
        setAdminUsers(snap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<AdminUserRecord, 'uid'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins')
    );

    const unsubSettings = onSnapshot(
      doc(db, 'notification_settings', 'default'),
      (snap) => {
        if (snap.exists()) {
          setNotificationSettings(snap.data() as NotificationSettings);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'notification_settings/default')
    );

    const unsubAnalytics = onSnapshot(
      query(collection(db, 'daily_analytics'), orderBy('date', 'asc'), limit(90)),
      (snap) => {
        setDailyAnalytics(snap.docs.map((d) => d.data() as DailyAnalyticsRecord));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'daily_analytics')
    );

    return () => {
      unsubBookings();
      unsubCustomers();
      unsubLine();
      unsubAudit();
      unsubAdmins();
      unsubSettings();
      unsubAnalytics();
    };
  }, [authReady, user, isAdmin]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }
      if (event.data?.type === 'LINE_LOGIN_SUCCESS' && event.data?.profile?.lineUserId) {
        const profile = event.data.profile as LineProfile;
        setLineProfile(profile);
        setLineLoginError('');
        setLineCallbackHint('');
        void linkLineProfileToCustomer(profile.lineUserId);
      } else if (event.data?.type === 'LINE_LOGIN_ERROR') {
        setLineLoginError(
          typeof event.data.error === 'string'
            ? event.data.error
            : 'ไม่สามารถเข้าสู่ระบบด้วย LINE ได้'
        );
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleConnectLineLogin = async () => {
    setLineLoginError('');
    setLineCallbackHint('');
    try {
      const res = await fetch('/api/auth/line/url');
      if (!res.ok) {
        throw new Error('ไม่สามารถเริ่มต้นการเชื่อมต่อ LINE Login ได้');
      }
      const data = (await res.json()) as {
        configured: boolean;
        url?: string;
        callbackUrl?: string;
      };
      if (!data.configured || !data.url) {
        setLineCallbackHint(
          `ยังไม่ได้ตั้งค่า LINE_LOGIN_CHANNEL_ID และ LINE_LOGIN_CHANNEL_SECRET ใน Secrets ของเซิร์ฟเวอร์ (Callback URL: ${data.callbackUrl || `${window.location.origin}/api/auth/line/callback`})`
        );
        return;
      }
      const popup = window.open(data.url, 'line_login_popup', 'width=520,height=680');
      if (!popup) {
        setLineLoginError('เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตป๊อปอัปเพื่อเข้าสู่ระบบ LINE');
      }
    } catch (err) {
      setLineLoginError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ LINE Login');
    }
  };

  const handleDisconnectLine = () => {
    setLineProfile(null);
    setLineLoginError('');
  };

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้');
    }
  };

  const handleSignOut = async () => {
    await signOutAccount();
    setActiveTab('book');
  };

  const selectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 1 row, 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => selectTab('book')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 rounded"
          >
            KiuFlow
          </button>

          {/* Zone 2: 5 concise single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    active
                      ? 'text-teal-800 border-teal-700 font-semibold'
                      : 'text-slate-600 border-transparent hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action + Mobile Menu Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                title={user.email || 'บัญชีผู้ใช้'}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 max-w-[180px]"
              >
                <span className="truncate">{user.displayName || user.email}</span>
                <LogOut className="w-3.5 h-3.5 shrink-0 text-slate-500" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span>เข้าสู่ระบบ</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="เปิดเมนูนำทาง"
              className="md:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Responsive Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-t border-slate-200 px-4 py-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={`w-full text-left px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                    active ? 'bg-teal-50 text-teal-800 font-semibold' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {authError && (
          <div role="alert" className="mb-6 p-3.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
            {authError}
          </div>
        )}

        {activeTab === 'book' && (
          <BookingPortal
            user={user}
            services={services}
            catalogReadyInFirestore={services.length > 0}
            slotMap={slotMap}
            customerProfile={customerProfile}
            lineProfile={lineProfile}
            lineLoginError={lineLoginError}
            lineCallbackHint={lineCallbackHint}
            onConnectLineLogin={handleConnectLineLogin}
            onDisconnectLine={handleDisconnectLine}
            onRequireSignIn={handleSignIn}
            onBookingCreated={() => setActiveTab('my_queues')}
          />
        )}

        {activeTab === 'my_queues' && (
          <MyBookingsView
            user={user}
            bookings={myBookings}
            loading={myBookingsLoading}
            onSignIn={handleSignIn}
            onGoToBook={() => setActiveTab('book')}
          />
        )}

        {activeTab === 'dashboard' && (
          <DailyDashboardView
            user={user}
            isAdmin={isAdmin}
            bookings={allBookings}
            notificationSettings={notificationSettings}
            onSignIn={handleSignIn}
          />
        )}

        {activeTab === 'analytics_crm' && (
          <CustomersAnalyticsView
            user={user}
            isAdmin={isAdmin}
            customers={allCustomers}
            bookings={allBookings}
            dailyAnalytics={dailyAnalytics}
            services={services}
            onSignIn={handleSignIn}
          />
        )}

        {activeTab === 'line_security' && (
          <LineSecurityView
            user={user}
            isAdmin={isAdmin}
            lineLogs={lineLogs}
            auditLogs={auditLogs}
            adminUsers={adminUsers}
            notificationSettings={notificationSettings}
            onSignIn={handleSignIn}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="bg-white border-t border-slate-200 py-5 px-4 sm:px-6 mt-auto">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>© {new Date().getFullYear()} KiuFlow Online Queue &amp; CRM Platform</span>
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => selectTab('book')} className="hover:text-slate-900">
              จองคิวบริการ
            </button>
            <button type="button" onClick={() => selectTab('my_queues')} className="hover:text-slate-900">
              ตรวจสอบสถานะคิว
            </button>
            <button type="button" onClick={() => selectTab('line_security')} className="hover:text-slate-900">
              นโยบายความปลอดภัย PDPA
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

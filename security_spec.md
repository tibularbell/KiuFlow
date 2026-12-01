# Security Specification & Payload-First Threat Model (Phase 0)

## 1. Data Invariants
1. **Service Existence & Integrity**: A booking cannot be created for a non-existent `serviceId`, and non-admins cannot create or modify service definitions or prices.
2. **Identity & Ownership**: Non-admin users can only create bookings with `userId == request.auth.uid`, `status == 'pending'`, and `createdAt == request.time`. They can only read/list their own bookings and customer profile.
3. **Terminal State Locking**: Once a booking reaches `'completed'` or `'cancelled'`, non-admins cannot mutate it. Non-admins can only transition their own `'pending'` or `'confirmed'` booking to `'cancelled'` via `affectedKeys().hasOnly(['status', 'updatedAt'])`.
4. **Privilege Escalation Prevention**: Customers cannot elevate their `tier` to `'vip'` or `'corporate'` on self-create/update, nor write to `/admins/{uid}`.
5. **PII Isolation**: `/slot_availability` contains strictly non-PII occupancy counters. `/customers` and `/bookings` PII fields are restricted to owner UID or verified admin.
6. **Immutability of Audit Logs**: `/line_notifications` and `/security_audit_logs` cannot be updated or deleted by any client.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Booking Write**: `create /bookings/b1` with `auth == null`.
2. **Unverified Email Spoof**: `create /bookings/b1` with `email: 'tibularbell@gmail.com'` and `email_verified: false`.
3. **Owner Spoofing**: `create /bookings/b1` with `userId: 'victim-uid'` while authenticated as `'attacker-uid'`.
4. **Status Shortcutting**: `create /bookings/b1` with `status: 'confirmed'` or `'completed'` by a non-admin customer.
5. **Shadow / Ghost Field Injection**: `create /bookings/b1` with extra key `isAdminOverride: true`.
6. **Orphan Service Reference**: `create /bookings/b1` with `serviceId: 'non_existent_svc'`.
7. **Timestamp Forgery**: `create /bookings/b1` with client-backdated `createdAt` (`!= request.time`).
8. **ID Poisoning**: `create /bookings/invalid..slash!!id` or > 128 char document ID.
9. **Terminal State Bypass**: Customer updating a `'completed'` booking back to `'pending'`.
10. **Customer PII Enumeration**: Non-admin calling `list /customers` without `where('ownerUid', '==', uid)`.
11. **Self-Assigned VIP Tier**: Customer updating `/customers/{uid}` with `tier: 'vip'` or `totalSpent: 999999`.
12. **Audit Log Tampering**: Any user attempting `update` or `delete` on `/security_audit_logs/{id}` or `/line_notifications/{id}`.

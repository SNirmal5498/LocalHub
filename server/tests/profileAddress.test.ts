import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import mongoose from 'mongoose';

dotenv.config();

import { RefreshToken, User, connectMongo } from '../db/db.js';
import authRoutes from '../routes/auth.routes.js';
import adminRoutes from '../routes/admin.routes.js';

async function runProfileAddressTests() {
  const runId = `test-prof-${Date.now()}`;
  const createdUserIds: string[] = [];
  let server: http.Server | null = null;

  try {
    await connectMongo();
    await RefreshToken.init();

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
      token?: string,
      body?: Record<string, any>
    ) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      if (path === '/auth/register' && json?.data?.user?._id) {
        createdUserIds.push(String(json.data.user._id));
      }
      return { status: res.status, body: json };
    };

    const regA = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Customer Alpha',
      email: `${runId}-a@example.com`,
      phone: '+91 9876543210',
      password: 'ProfilePass123!',
      role: 'customer',
    });
    assert.equal(regA.status, 201);
    const tokenA = regA.body.data.token as string;
    const userAId = String(regA.body.data.user._id);

    const regB = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Customer Beta',
      email: `${runId}-b@example.com`,
      phone: '+91 9876543211',
      password: 'ProfilePass123!',
      role: 'customer',
    });
    assert.equal(regB.status, 201);
    const tokenB = regB.body.data.token as string;
    const userBId = String(regB.body.data.user._id);

    // 1. Unauthenticated requests rejected (401)
    assert.equal((await requestJson('/auth/profile', 'GET')).status, 401);
    assert.equal((await requestJson('/auth/profile', 'PUT', undefined, { name: 'Hack' })).status, 401);
    assert.equal((await requestJson('/auth/addresses', 'GET')).status, 401);
    assert.equal((await requestJson('/auth/addresses', 'POST', undefined, {})).status, 401);
    assert.equal((await requestJson('/auth/addresses/123', 'PUT', undefined, {})).status, 401);
    assert.equal((await requestJson('/auth/addresses/123/default', 'PATCH')).status, 401);
    assert.equal((await requestJson('/auth/addresses/123', 'DELETE')).status, 401);
    console.log('PASS [1]: Unauthenticated profile and address requests rejected (401)');

    // 2. View & update profile safely without leaking sensitive fields
    const getProfA = await requestJson('/auth/profile', 'GET', tokenA);
    assert.equal(getProfA.status, 200);
    assert.equal(getProfA.body.data.email, `${runId}-a@example.com`);
    assert.equal(getProfA.body.data.password, undefined);
    assert.equal(getProfA.body.data.passwordResetTokenHash, undefined);

    const updProfA = await requestJson('/auth/profile', 'PUT', tokenA, {
      name: 'Customer Alpha Updated',
      phone: '+91 9988776655',
    });
    assert.equal(updProfA.status, 200);
    assert.equal(updProfA.body.data.name, 'Customer Alpha Updated');
    assert.equal(updProfA.body.data.phone, '+91 9988776655');

    // Invalid profile payloads rejected
    assert.equal((await requestJson('/auth/profile', 'PUT', tokenA, { name: 'A' })).status, 400);
    assert.equal((await requestJson('/auth/profile', 'PUT', tokenA, { phone: '123' })).status, 400);

    // Protected field escalation rejected (403)
    for (const protectedPayload of [
      { role: 'admin' },
      { status: 'suspended' },
      { email: 'spoof@example.com' },
      { userId: userBId },
      { tokenVersion: 99 },
    ]) {
      const blocked = await requestJson('/auth/profile', 'PUT', tokenA, protectedPayload);
      assert.equal(blocked.status, 403);
    }
    console.log('PASS [2]: Customer views/updates permitted profile fields; invalid & protected edits rejected');

    // 3. Invalid address validation (Indian PIN & international formats)
    const invalidAddresses = [
      // Missing required fullName / houseNumber
      { phone: '+91 9876543210', street: 'MG Road', city: 'Bengaluru', state: 'KA', postalCode: '560001', country: 'India' },
      // Invalid phone
      { fullName: 'Alpha', phone: '999', houseNumber: '12', street: 'MG Road', city: 'Bengaluru', state: 'KA', postalCode: '560001', country: 'India', addressType: 'Home' },
      // Invalid Indian PIN (starts with 0)
      { fullName: 'Alpha', phone: '+91 9876543210', houseNumber: '12', street: 'MG Road', city: 'Bengaluru', state: 'KA', postalCode: '012345', country: 'India', addressType: 'Home' },
      // Invalid Indian PIN (only 5 digits)
      { fullName: 'Alpha', phone: '+91 9876543210', houseNumber: '12', street: 'MG Road', city: 'Bengaluru', state: 'KA', postalCode: '56001', country: 'India', addressType: 'Home' },
      // Invalid addressType
      { fullName: 'Alpha', phone: '+91 9876543210', houseNumber: '12', street: 'MG Road', city: 'Bengaluru', state: 'KA', postalCode: '560001', country: 'India', addressType: 'SecretBase' },
      // Invalid non-India postal code
      { fullName: 'Alpha', phone: '+44 20 7946 0958', houseNumber: '10', street: 'Downing St', city: 'London', state: 'Greater London', postalCode: '!', country: 'United Kingdom', addressType: 'Work' },
    ];
    for (const bad of invalidAddresses) {
      const badRes = await requestJson('/auth/addresses', 'POST', tokenA, bad);
      assert.equal(badRes.status, 400, `Expected 400 for bad address: ${JSON.stringify(bad)}`);
    }

    // Spoofed ownership on POST /addresses rejected (403)
    const spoofOwnerAddr = await requestJson('/auth/addresses', 'POST', tokenA, {
      userId: userBId,
      fullName: 'Alpha',
      phone: '+91 9876543210',
      houseNumber: '12',
      street: 'MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      addressType: 'Home',
    });
    assert.equal(spoofOwnerAddr.status, 403);
    console.log('PASS [3]: Invalid Indian PIN, missing fields, invalid foreign postal & spoofed ownership rejected');

    // 4. Add Indian address (auto-default), add international address as new default, enforce single default
    const addHomeA = await requestJson('/auth/addresses', 'POST', tokenA, {
      fullName: 'Customer Alpha',
      phone: '+91 9876543210',
      houseNumber: 'Flat 4B',
      street: 'Indiranagar 100ft Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560 038', // space normalized cleanly -> 560038
      country: 'India',
      landmark: 'Near Metro',
      addressType: 'Home',
      isDefault: false,
    });
    assert.equal(addHomeA.status, 201);
    assert.equal(addHomeA.body.data.postalCode, '560038');
    assert.equal(addHomeA.body.data.isDefault, true); // first address automatically default
    const addrA1Id = String(addHomeA.body.data._id);

    const addWorkA = await requestJson('/auth/addresses', 'POST', tokenA, {
      fullName: 'Customer Alpha Work',
      phone: '+44 20 7946 0958',
      houseNumber: 'Suite 210',
      street: 'Baker Street',
      city: 'London',
      state: 'Greater London',
      postalCode: 'SW1A 1AA',
      country: 'United Kingdom',
      addressType: 'Work',
      isDefault: true,
    });
    assert.equal(addWorkA.status, 201);
    assert.equal(addWorkA.body.data.isDefault, true);
    const addrA2Id = String(addWorkA.body.data._id);

    const listA = await requestJson('/auth/addresses', 'GET', tokenA);
    assert.equal(listA.status, 200);
    assert.equal(listA.body.data.length, 2);
    assert.equal(listA.body.data.filter((a: any) => a.isDefault).length, 1);
    assert.equal(String(listA.body.data.find((a: any) => a.isDefault)._id), addrA2Id);
    console.log('PASS [4]: Multiple addresses (India PIN + UK postcode) created with strictly 1 default');

    // 5. Edit existing address & change default via PATCH
    const editWorkA = await requestJson(`/auth/addresses/${addrA2Id}`, 'PUT', tokenA, {
      fullName: 'Customer Alpha Office',
      phone: '+1 415 555 0199',
      houseNumber: '1 Market St',
      street: 'Steuart Tower',
      city: 'San Francisco',
      state: 'California',
      postalCode: '94105',
      country: 'United States',
      landmark: 'Ferry Building',
      addressType: 'Other',
      isDefault: false,
    });
    assert.equal(editWorkA.status, 200);
    assert.equal(editWorkA.body.data.city, 'San Francisco');

    const switchDefaultA = await requestJson(`/auth/addresses/${addrA1Id}/default`, 'PATCH', tokenA);
    assert.equal(switchDefaultA.status, 200);
    assert.equal(switchDefaultA.body.addresses.filter((a: any) => a.isDefault).length, 1);
    assert.equal(String(switchDefaultA.body.addresses.find((a: any) => a.isDefault)._id), addrA1Id);
    console.log('PASS [5]: Editing address & changing default address works');

    // 6. Customer B cannot view, edit, set-default, or delete Customer A's addresses
    const addB = await requestJson('/auth/addresses', 'POST', tokenB, {
      fullName: 'Customer Beta',
      phone: '+91 9876543211',
      houseNumber: '99',
      street: 'Residency Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560025',
      country: 'India',
      addressType: 'Home',
      isDefault: true,
    });
    assert.equal(addB.status, 201);
    const addrBId = String(addB.body.data._id);

    const bList = await requestJson('/auth/addresses', 'GET', tokenB);
    assert.equal(bList.body.data.length, 1);
    assert.equal(String(bList.body.data[0]._id), addrBId);

    // A attempts to mutate B's address ID
    assert.equal(
      (
        await requestJson(`/auth/addresses/${addrBId}`, 'PUT', tokenA, {
          fullName: 'Hijacked',
          phone: '+91 9876543210',
          houseNumber: '1',
          street: 'Hijack',
          city: 'Delhi',
          state: 'Delhi',
          postalCode: '110001',
          country: 'India',
          addressType: 'Home',
        })
      ).status,
      404
    );
    assert.equal((await requestJson(`/auth/addresses/${addrBId}/default`, 'PATCH', tokenA)).status, 404);
    assert.equal((await requestJson(`/auth/addresses/${addrBId}`, 'DELETE', tokenA)).status, 404);

    // Confirm Customer B's data remained untouched
    const bVerify = await User.findById(userBId);
    assert.equal(bVerify?.addresses?.length, 1);
    assert.equal(bVerify?.addresses?.[0].fullName, 'Customer Beta');
    console.log('PASS [6]: Cross-customer isolation verified (Customer A cannot touch Customer B addresses)');

    // 7. Deleting default address promotes next remaining address safely
    const delDefaultA = await requestJson(`/auth/addresses/${addrA1Id}`, 'DELETE', tokenA);
    assert.equal(delDefaultA.status, 200);
    assert.equal(delDefaultA.body.addresses.length, 1);
    assert.equal(String(delDefaultA.body.addresses[0]._id), addrA2Id);
    assert.equal(delDefaultA.body.addresses[0].isDefault, true);

    const delLastA = await requestJson(`/auth/addresses/${addrA2Id}`, 'DELETE', tokenA);
    assert.equal(delLastA.status, 200);
    assert.equal(delLastA.body.addresses.length, 0);
    console.log('PASS [7]: Deleting default address safely promotes next remaining address');

    // 8. Existing login & role permissions intact
    const loginA = await requestJson('/auth/login', 'POST', undefined, {
      email: `${runId}-a@example.com`,
      password: 'ProfilePass123!',
    });
    assert.equal(loginA.status, 200);
    assert.equal(loginA.body.data.user.role, 'customer');

    const adminForbidden = await requestJson('/admin/users', 'GET', tokenA);
    assert.equal(adminForbidden.status, 403);
    console.log('PASS [8]: Login & role restrictions intact');

    console.log('\nALL PROFILE & ADDRESS MANAGEMENT TESTS PASSED');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdUserIds.length ? RefreshToken.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdUserIds.length ? User.deleteMany({ _id: { $in: createdUserIds } }) : Promise.resolve(),
    ]);
    await mongoose.disconnect().catch(() => {});
  }
}

runProfileAddressTests().catch(err => {
  console.error('PROFILE & ADDRESS TEST FAILED:', err);
  process.exitCode = 1;
});

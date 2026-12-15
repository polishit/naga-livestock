/**
 * Demo data for every owner ↔ office process, made by using the system itself (as the office and
 * as owners, through the same API the app uses), so codes, messages, notifications and history are
 * exactly what the app would make. Run by `pnpm db:seed` after the masterlist demo data.
 *
 * Owners who can sign in to the owner app (password Livestock@2026):
 *   Juan Dela Cruz 09175551000 · Maria Santos 09175551037 · Ramon Mendoza 09175551074
 *   Luz Navarro 09175551148 · Manuel Belmonte 09175551185
 * Waiting for the office to verify: Rosa Villanueva 09175552001 (new account).
 */
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { isoDate } from '@livestock/shared';
import { createApp } from '../src/app';
import { prisma } from '../src/db';

type Agent = ReturnType<typeof request.agent>;
type Res = { status: number; body: Record<string, unknown> & { id?: number; code?: string } };

const PASSWORD = 'Livestock@2026';
const day = (n: number) => isoDate(new Date(Date.now() + n * 86_400_000));

/** Fails the seed with the reason, so a broken step is never silent. */
function ok(r: Res, what: string): Res['body'] & { id: number; code: string } {
  if (r.status >= 400) throw new Error(`Demo step failed (${what}): ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as Res['body'] & { id: number; code: string };
}

/** A plain ID card picture for the account waiting to be verified (kept in the database). */
const ID_CARD = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
<rect width="640" height="400" rx="24" fill="#eef4ee"/><rect x="0" y="0" width="640" height="70" rx="24" fill="#1d4a2e"/>
<text x="32" y="45" font-family="Arial" font-size="24" fill="#fff" font-weight="bold">PHILIPPINE IDENTIFICATION CARD · DEMO</text>
<rect x="32" y="100" width="150" height="190" rx="10" fill="#c9d8c9"/><circle cx="107" cy="170" r="38" fill="#9db59d"/>
<rect x="62" y="215" width="90" height="60" rx="30" fill="#9db59d"/>
<text x="210" y="130" font-family="Arial" font-size="18" fill="#555">Last Name, First Name</text>
<text x="210" y="165" font-family="Arial" font-size="30" fill="#111" font-weight="bold">VILLANUEVA, ROSA</text>
<text x="210" y="215" font-family="Arial" font-size="18" fill="#555">PhilSys Card Number</text>
<text x="210" y="248" font-family="Arial" font-size="26" fill="#111">5502-1987-3341-0007</text>
<text x="210" y="300" font-family="Arial" font-size="18" fill="#555">Address: Zone 2, Pacol, Naga City</text>
<text x="32" y="370" font-family="Arial" font-size="15" fill="#888">Sample picture for the demo only. Not a real ID.</text></svg>`;

export async function seedDemoFlows() {
  const app = createApp({ quiet: true });
  const login = async (id: string) => {
    const a = request.agent(app);
    ok(await a.post('/api/auth/login').send({ email: id, password: PASSWORD }), `sign in ${id}`);
    return a;
  };

  /* ---------------- owner app accounts ---------------- */
  const hash = await bcrypt.hash(PASSWORD, 10);
  const owner = (name: string) => prisma.owner.findFirstOrThrow({ where: { fullName: name } });
  const farm = (name: string) => prisma.farm.findFirstOrThrow({ where: { name } });
  const ACCOUNTS: [string, string][] = [
    ['Juan Dela Cruz', '09175551000'],
    ['Maria Santos', '09175551037'],
    ['Ramon Mendoza', '09175551074'],
    ['Luz Navarro', '09175551148'],
    ['Manuel Belmonte', '09175551185'],
  ];
  for (const [name, phone] of ACCOUNTS) {
    const o = await owner(name);
    await prisma.user.create({
      data: {
        name,
        email: `${phone}@owner.local`,
        phone,
        role: 'OWNER',
        ownerId: o.id,
        passwordHash: hash,
        mustChangePassword: false,
      },
    });
  }
  const admin = await login('admin@nagacityvet.gov.ph');
  const juan = await login('09175551000');
  const maria = await login('09175551037');
  const ramon = await login('09175551074');
  const luz = await login('09175551148');
  const manuel = await login('09175551185');

  const hillside = await farm('Hillside Ranch');
  const groundZero = await farm('Ground Zero Piggery');
  const mariaFarm = await farm('Cararayan Hog Farm');
  const carolina = await farm('Carolina Cattle Range');
  const pacolPoultry = await farm('Pacol Poultry House');
  const pacolCarabao = await farm('Pacol Carabao Yard');
  const belmonte = await farm('Belmonte Mixed Farm');

  /* ---------------- a new owner waiting to be verified, and a new farm ---------------- */
  {
    const key = 'ids/demo-rosa-villanueva.svg';
    await prisma.storedFile.upsert({
      where: { key },
      create: {
        key,
        contentType: 'image/svg+xml',
        size: ID_CARD.length,
        data: new Uint8Array(Buffer.from(ID_CARD)),
      },
      update: {},
    });
    // Also on this computer's disk, for a local server that keeps files on disk.
    await import('../src/storage')
      .then((m) => m.storage.put(key, Buffer.from(ID_CARD), 'image/svg+xml'))
      .catch(() => undefined);
    const last = await prisma.owner.findFirst({ orderBy: { id: 'desc' } });
    const rosa = await prisma.owner.create({
      data: {
        code: `OWN-${String((last?.id ?? 0) + 1).padStart(4, '0')}`,
        fullName: 'Rosa Villanueva',
        barangay: 'Pacol',
        zone: 'Zone 2',
        contact: '09175552001',
        status: 'PENDING',
        selfRegistered: true,
        idType: 'PHILSYS',
        idNumber: '5502-1987-3341-0007',
        idPhotoKeys: [key],
        submittedAt: new Date(Date.now() - 2 * 3600_000),
        source: 'Owner app',
      },
    });
    await prisma.user.create({
      data: {
        name: rosa.fullName,
        email: '09175552001@owner.local',
        phone: '09175552001',
        role: 'OWNER',
        ownerId: rosa.id,
        passwordHash: hash,
      },
    });
  }
  // Manuel registers a second farm in the app: it waits for the office's check.
  ok(
    await manuel.post('/api/my/farms').send({
      name: 'Belmonte Duck Pond',
      type: 'backyard',
      barangay: 'Del Rosario',
      lat: (belmonte.lat ?? 13.62) + 0.0012,
      lng: (belmonte.lng ?? 123.2) + 0.0009,
      gpsAccuracy: 9,
      livestock: [{ species: 'Ducks', count: 45 }],
    }),
    'farm registration',
  );

  /* ---------------- service requests, one at every step ---------------- */
  const ask = async (who: Agent, body: Record<string, unknown>, what: string) =>
    ok(await who.post('/api/my/service-requests').send(body), `request ${what}`);
  const office = async (id: number, body: Record<string, unknown>, what: string) =>
    ok(await admin.post(`/api/review/service-requests/${id}`).send(body), what);

  // 1. New, waiting for the office.
  await ask(
    juan,
    {
      farmId: hillside.id,
      serviceType: 'DEWORMING',
      species: 'Goat',
      preferredDate: day(5),
      note: '16 goats',
    },
    'new',
  );
  // 2. New, and the owner's preferred day already passed: "Late".
  const late = await ask(
    luz,
    {
      farmId: pacolPoultry.id,
      serviceType: 'CHECKUP',
      species: 'Chicken',
      preferredDate: day(2),
      note: 'Hens laying less',
    },
    'late',
  );
  await prisma.serviceRequest.update({
    where: { id: late.id },
    data: {
      preferredDate: new Date(`${day(-3)}T00:00:00.000Z`),
      createdAt: new Date(Date.now() - 6 * 86_400_000),
    },
  });
  // 3. Approved, the date not set yet.
  const appr = await ask(
    juan,
    { farmId: hillside.id, serviceType: 'VACCINATION', species: 'Carabao' },
    'approved',
  );
  await office(appr.id, { status: 'APPROVED', response: 'We will call you to set the date.' }, 'approve');
  // 4. Scheduled for tomorrow.
  const tom = await ask(
    maria,
    { farmId: mariaFarm.id, serviceType: 'VACCINATION', species: 'Pig' },
    'tomorrow',
  );
  await office(
    tom.id,
    { status: 'SCHEDULED', scheduledDate: day(1), scheduledTime: '9:00 AM' },
    'schedule tomorrow',
  );
  // 5. Scheduled today: record it with Scan & Serve (NC-C-0001, on this farm) and it closes by itself.
  const today = await ask(
    ramon,
    { farmId: carolina.id, serviceType: 'DEWORMING', species: 'Cattle' },
    'today',
  );
  await office(
    today.id,
    { status: 'SCHEDULED', scheduledDate: day(0), scheduledTime: '10:00 AM' },
    'schedule today',
  );
  // 6. Completed by the team; the owner has not confirmed it yet.
  const done = await ask(ramon, { farmId: carolina.id, serviceType: 'CHECKUP', species: 'Cattle' }, 'done');
  await office(done.id, { status: 'SCHEDULED', scheduledDate: day(0), scheduledTime: '8:00 AM' }, 'schedule');
  await office(
    done.id,
    { status: 'DONE', response: 'All 14 head checked. Two had mild fever; vitamins given.' },
    'complete',
  );
  // 7. Completed and confirmed by the owner.
  const conf = await ask(
    manuel,
    { farmId: belmonte.id, serviceType: 'DEWORMING', species: 'Goat' },
    'confirmed',
  );
  await office(conf.id, { status: 'SCHEDULED', scheduledDate: day(0) }, 'schedule');
  await office(conf.id, { status: 'DONE' }, 'complete');
  ok(await manuel.post(`/api/my/service-requests/${conf.id}/confirm`).send({}), 'owner confirms');
  // 8. Declined with the reason: the owner can "Request Again".
  const dec = await ask(
    manuel,
    { farmId: belmonte.id, serviceType: 'VACCINATION', species: 'Pig' },
    'declined',
  );
  await office(
    dec.id,
    {
      status: 'DECLINED',
      response: 'Hog cholera vaccine is out of stock until next week. Please request again after Dec 22.',
    },
    'decline',
  );
  // 9. Booked, then cancelled by the owner: the office's To Do says "do not go".
  const can = await ask(maria, { farmId: mariaFarm.id, serviceType: 'CHECKUP', species: 'Pig' }, 'cancelled');
  await office(can.id, { status: 'SCHEDULED', scheduledDate: day(3), scheduledTime: '2:00 PM' }, 'schedule');
  ok(
    await maria.post(`/api/my/service-requests/${can.id}/cancel`).send({ reason: 'The pigs were sold.' }),
    'cancel',
  );
  // 10. Booked, then the owner asked for another date.
  const mv = await ask(ramon, { farmId: carolina.id, serviceType: 'VACCINATION', species: 'Cattle' }, 'move');
  await office(mv.id, { status: 'SCHEDULED', scheduledDate: day(2), scheduledTime: '9:00 AM' }, 'schedule');
  ok(
    await ramon
      .post(`/api/my/service-requests/${mv.id}/reschedule`)
      .send({ preferredDate: day(9), reason: 'I will be in Legazpi that day.' }),
    'another date',
  );

  /* ---------------- drives (activities) and sign-ups ---------------- */
  const drive = async (body: Record<string, unknown>) =>
    ok(await admin.post('/api/activities').send(body), 'drive');
  const hog = await drive({
    kind: 'VACCINATION',
    title: 'Hog cholera vaccination drive',
    vaccine: 'Hog cholera vaccine',
    species: 'Pig',
    barangay: 'Cararayan',
    date: day(4),
    time: '8:00 AM',
    venue: 'Cararayan barangay hall',
  });
  ok(
    await juan
      .post(`/api/my/activities/${hog.id}/signup`)
      .send({ farmId: groundZero.id, species: 'Pig', heads: 12 }),
    'sign up',
  );
  const ms = ok(
    await maria
      .post(`/api/my/activities/${hog.id}/signup`)
      .send({ farmId: mariaFarm.id, species: 'Pig', heads: 20 }),
    'sign up',
  );
  ok(await maria.post(`/api/my/signups/${ms.id}/cancel`).send({}), 'cancel sign-up');
  const chip = await drive({
    kind: 'CHIPPING',
    title: 'RFID chipping drive',
    species: 'Cattle',
    barangay: 'Carolina',
    date: day(6),
    time: '7:30 AM',
    venue: 'Carolina covered court',
  });
  ok(
    await ramon
      .post(`/api/my/activities/${chip.id}/signup`)
      .send({ farmId: carolina.id, species: 'Cattle', heads: 6 }),
    'sign up',
  );
  // Today in Pacol: on To Do as "record who came, then close it".
  const dew = await drive({
    kind: 'DEWORMING',
    title: 'Carabao deworming day',
    vaccine: 'Albendazole',
    species: 'Carabao',
    barangay: 'Pacol',
    date: day(0),
    time: '8:00 AM',
    venue: 'Pacol plaza',
  });
  ok(
    await luz
      .post(`/api/my/activities/${dew.id}/signup`)
      .send({ farmId: pacolCarabao.id, species: 'Carabao', heads: 3 }),
    'sign up',
  );

  /* ---------------- disease reports, head counts, missing animals ---------------- */
  ok(
    await luz.post('/api/my/reports').send({
      farmId: pacolPoultry.id,
      species: 'Chicken',
      signs: ['DIARRHEA', 'NO_APPETITE'],
      symptoms: 'About 20 chickens are weak with green droppings since yesterday. Two died this morning.',
      affected: 20,
      deaths: 2,
      lat: pacolPoultry.lat,
      lng: pacolPoultry.lng,
      gpsAccuracy: 10,
    }),
    'disease report',
  );
  const pigs = ok(
    await maria.post('/api/my/reports').send({
      farmId: mariaFarm.id,
      species: 'Pig',
      signs: ['BREATHING'],
      symptoms: 'Four piglets are coughing.',
      affected: 4,
      deaths: 0,
    }),
    'disease report',
  );
  ok(
    await admin.post(`/api/review/reports/${pigs.id}`).send({
      decision: 'REQUEST_INFO',
      message:
        'How many days have they been coughing, and do they still eat? Please send a photo if you can.',
    }),
    'ask the owner',
  );
  ok(
    await juan.post('/api/my/population').send({
      farmId: hillside.id,
      species: 'Goat',
      reason: 'BIRTH',
      quantity: 3,
      note: 'Three kids born this week.',
    }),
    'head count update',
  );
  ok(
    await ramon.post('/api/my/missing').send({
      farmId: carolina.id,
      species: 'Cattle',
      heads: 1,
      description: 'Brown heifer with a white patch on the forehead.',
      lastSeenAt: day(-2),
      lastSeenPlace: 'Upper Carolina pasture, near the creek',
    }),
    'missing report',
  );

  /* ---------------- messages ---------------- */
  ok(
    await juan
      .post('/api/my/messages')
      .send({ text: 'Good morning po. May bakuna po ba kayo para sa kalabaw ngayong buwan?' }),
    'message',
  );
  ok(await luz.post('/api/my/messages').send({ text: 'Salamat po sa pagpunta kahapon.' }), 'message');
  const luzId = (await owner('Luz Navarro')).id;
  await admin.get(`/api/messages/${luzId}`);
  ok(await admin.post(`/api/messages/${luzId}`).send({ text: 'Walang anuman po. Ingat po kayo.' }), 'reply');
  await luz.get('/api/my/messages');
  const ramonId = (await owner('Ramon Mendoza')).id;
  ok(
    await admin
      .post(`/api/messages/${ramonId}`)
      .send({ text: 'Good day po. Please bring the cattle passbook on the chipping drive.' }),
    'office message',
  );

  /* ---------------- announcement ---------------- */
  ok(
    await admin.post('/api/announcements').send({
      title: 'ASF reminder: do not feed swill',
      body: 'Kitchen leftovers can carry African Swine Fever. Feed commercial feed only, and report sick pigs in the app or call the City Veterinary Office.',
      audience: 'ALL',
      species: ['Pig'],
    }),
    'announcement',
  );

  /* ---------------- a chip to collect ---------------- */
  // A goat with a chip died: its chip is listed "To Collect" and on To Do.
  const goat = await prisma.animal.findFirstOrThrow({ where: { code: 'NC-G-0004' } });
  const freeChip = await prisma.rfidChip.findFirstOrThrow({
    where: { status: 'AVAILABLE' },
    orderBy: { id: 'asc' },
  });
  ok(
    await admin.post(`/api/animals/${goat.id}/chip`).send({ number: freeChip.number, date: day(-20) }),
    'put chip on goat',
  );
  ok(await admin.patch(`/api/animals/${goat.id}`).send({ status: 'DECEASED' }), 'goat died');

  /* ---------------- the confirmed ASF case has its monitoring zone ---------------- */
  const asf = await prisma.diseaseCase.findFirst({
    where: { status: 'POSITIVE', closedAt: null, voidedAt: null, lat: { not: null } },
    orderBy: { id: 'asc' },
  });
  if (asf && !(await prisma.monitoringZone.findFirst({ where: { caseId: asf.id } }))) {
    const z = await prisma.monitoringZone.create({
      data: {
        code: 'ZONE-TMP',
        caseId: asf.id,
        disease: asf.disease,
        barangay: asf.barangay,
        lat: asf.lat!,
        lng: asf.lng!,
        radiusM: 1000,
        guidance:
          'Check your animals every day. Do not move, sell or slaughter animals from your farm without asking the City Veterinary Office.',
        createdBy: 'System (automatic)',
        createdAt: new Date(Date.now() - 5 * 86_400_000),
      },
    });
    await prisma.monitoringZone.update({
      where: { id: z.id },
      data: { code: `ZONE-${String(z.id).padStart(4, '0')}` },
    });
  }

  console.log(
    'Owner app demo: 6 owner logins (password Livestock@2026), 10 service requests at every step, 3 drives, 2 disease reports, messages, a missing animal, a chip to collect.',
  );
}
